import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CopyStatus, LoanStatus } from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AuditService } from '../audit/audit.service';
import { takeBackChallenges } from '../challenges/challenge-progress';
import { findUndoable } from '../audit/undo-window';
import { extractRow } from './circulation-sql';
import { releaseCopy } from './release-copy';
import { takeBackCredit } from '../fines/fine-events';

/**
 * Takes back a checkout or return the same staff member made moments ago, unless
 * something else has happened to the copy or loan since.
 */
@Injectable()
export class DeskUndoService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  /** Locks in the same order as a checkout and a return: the copy, then the loan. */
  private async lockLoan(manager: EntityManager, libraryId: string, loanId: string) {
    const [copy] = await manager.query(
      `SELECT c.* FROM "book_copies" c
       WHERE c."copy_id" = (SELECT "copy_id" FROM "loans" WHERE "library_id" = $1 AND "loan_id" = $2)
       FOR UPDATE`,
      [libraryId, loanId],
    );
    const [loan] = await manager.query(`SELECT * FROM "loans" WHERE "library_id" = $1 AND "loan_id" = $2 FOR UPDATE`, [
      libraryId,
      loanId,
    ]);
    if (!copy || !loan) throw new NotFoundException('This loan no longer exists. It may already have been undone.');
    return { copy, loan };
  }

  /** Removes the loan, as if the checkout never happened. */
  async undoCheckout(organizationId: string, libraryId: string, actorUserId: string, loanId: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const { copy, loan } = await this.lockLoan(manager, libraryId, loanId);
      const { oldValue: before } = await findUndoable(manager, {
        libraryId,
        actorUserId,
        action: 'CHECKOUT_BOOK',
        entityId: loanId,
      });
      const [{ count: fines }] = await manager.query(`SELECT COUNT(*)::int AS count FROM "fines" WHERE "loan_id" = $1`, [
        loanId,
      ]);
      if (loan.status !== LoanStatus.ACTIVE || loan.extension_count > 0 || fines > 0) {
        throw new ConflictException("This loan has changed since the checkout, so it can't be undone.");
      }

      if (before.releasedCopy) await this.setAsideAgain(manager, before.releasedCopy);
      await manager.query(`DELETE FROM "copy_history" WHERE "loan_id" = $1`, [loanId]);
      if (before.condition) {
        await manager.query(`UPDATE "book_copies" SET "condition" = $2 WHERE "copy_id" = $1`, [copy.copy_id, before.condition]);
      }
      await manager.query(`UPDATE "blind_dates" SET "taken_at" = NULL WHERE "copy_id" = $1 AND "taken_at" >= $2`, [
        copy.copy_id,
        loan.checked_out_at,
      ]);
      await manager.query(`DELETE FROM "loans" WHERE "loan_id" = $1`, [loanId]);
      if (before.reservation) {
        await manager.query(
          `UPDATE "reservations" SET "status" = $2, "assigned_copy_id" = $3, "fulfilled_at" = NULL
           WHERE "reservation_id" = $1`,
          [before.reservation.reservationId, before.reservation.status, before.reservation.assignedCopyId],
        );
      }
      if (before.copyStatus === CopyStatus.AVAILABLE) {
        // Someone may have asked for the book in the meantime.
        await releaseCopy(manager, { copyId: copy.copy_id, editionId: copy.edition_id, libraryId });
      } else {
        await manager.query(
          `UPDATE "book_copies" SET "status" = $2, "current_location_id" = $3, "updated_at" = NOW() WHERE "copy_id" = $1`,
          [copy.copy_id, before.copyStatus, before.copyLocationId],
        );
      }
      // The reader's own message about the checkout also holds the want-to-read entry it removed.
      const message = extractRow(
        await manager.query(`DELETE FROM "notifications" WHERE "dedupe_key" = $1 RETURNING "payload"`, [
          `notif-loan-${loanId}`,
        ]),
      );
      const wishlist = message.payload?.wishlist;
      if (wishlist) {
        await manager.query(
          `INSERT INTO "wishlist_items" ("library_id", "user_id", "book_id", "waiting", "created_at")
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [libraryId, loan.reader_user_id, wishlist.bookId, wishlist.waiting, wishlist.createdAt],
        );
      }
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'UNDO_CHECKOUT',
          entityType: 'LOAN',
          entityId: loanId,
          oldValue: { readerUserId: loan.reader_user_id, barcode: copy.barcode },
        },
        manager,
      );
      return { undone: true };
    });
  }

  /** The reader had taken a different copy than the one on hold for them; that one goes back on hold. */
  private async setAsideAgain(
    manager: EntityManager,
    released: { copyId: string; locationId: string | null; nextReservationId: string | null },
  ) {
    const [copy] = await manager.query(`SELECT "status" FROM "book_copies" WHERE "copy_id" = $1 FOR UPDATE`, [released.copyId]);
    const [hold] = await manager.query(
      `SELECT "reservation_id", "status" FROM "reservations"
       WHERE "assigned_copy_id" = $1 AND "status" IN ('ALLOCATED', 'READY_FOR_PICKUP') FOR UPDATE`,
      [released.copyId],
    );
    const untouched =
      copy?.status === (released.nextReservationId ? CopyStatus.ON_HOLD : CopyStatus.AVAILABLE) &&
      (hold?.reservation_id ?? null) === released.nextReservationId &&
      hold?.status !== 'READY_FOR_PICKUP';
    if (!untouched) {
      throw new ConflictException("The copy that was on hold has been used since, so the checkout can't be undone.");
    }
    if (hold) await this.backToWaitlist(manager, hold.reservation_id);
    await manager.query(
      `UPDATE "book_copies" SET "status" = 'ON_HOLD', "current_location_id" = $2, "updated_at" = NOW() WHERE "copy_id" = $1`,
      [released.copyId, released.locationId],
    );
  }

  private backToWaitlist(manager: EntityManager, reservationId: string) {
    return manager.query(
      `UPDATE "reservations" SET "status" = 'WAITLISTED', "assigned_copy_id" = NULL, "allocated_at" = NULL
       WHERE "reservation_id" = $1`,
      [reservationId],
    );
  }

  /** Reopens the loan. Whoever the copy was set aside for goes back to their place in the queue. */
  async undoReturn(organizationId: string, libraryId: string, actorUserId: string, loanId: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const { copy, loan } = await this.lockLoan(manager, libraryId, loanId);
      const { oldValue: before, newValue: after } = await findUndoable(manager, {
        libraryId,
        actorUserId,
        action: 'RETURN_BOOK',
        entityId: loanId,
      });
      const [hold] = await manager.query(
        `SELECT "reservation_id", "status" FROM "reservations"
         WHERE "assigned_copy_id" = $1 AND "status" IN ('ALLOCATED', 'READY_FOR_PICKUP')
         FOR UPDATE`,
        [copy.copy_id],
      );
      const untouched =
        loan.status === LoanStatus.RETURNED &&
        copy.library_id === libraryId && // it may have moved to another branch
        copy.status === after.nextStatus &&
        (hold?.reservation_id ?? null) === (before.nextReservationId ?? null) &&
        hold?.status !== 'READY_FOR_PICKUP';
      if (!untouched) {
        throw new ConflictException("Something has happened to this copy since the return, so it can't be undone.");
      }

      if (before.replacementId) {
        const [, removed] = await manager.query(
          `DELETE FROM "copy_replacements" WHERE "replacement_id" = $1 AND "status" = 'REQUESTED'`,
          [before.replacementId],
        );
        if (!removed) {
          throw new ConflictException("The replacement request has moved on since the return, so it can't be undone.");
        }
      }
      const [fee] = await manager.query(
        `SELECT 1 FROM "fines" WHERE "loan_id" = $1 AND "fine_type" = 'DAMAGE_FEE' AND "status" <> 'WAIVED'`,
        [loanId],
      );
      if (fee) throw new ConflictException('A damage fee was charged for this return. Waive it first, then undo the return.');
      // What was written down when the book went out stays.
      await manager.query(
        `DELETE FROM "copy_history" h USING "loans" n
         WHERE h."loan_id" = $1 AND n."loan_id" = $1 AND h."created_at" >= n."returned_at"`,
        [loanId],
      );
      if (before.credit) await takeBackCredit(manager, loanId, before.credit);
      if (hold) await this.backToWaitlist(manager, hold.reservation_id);
      await manager.query(
        `UPDATE "loans" SET "status" = $2, "returned_at" = NULL, "in_reader_history" = $3 WHERE "loan_id" = $1`,
        [loanId, before.loanStatus, before.inReaderHistory],
      );
      if (loan.reader_user_id) await takeBackChallenges(manager, libraryId, loan.reader_user_id, loan.returned_at);
      await manager.query(
        `UPDATE "book_copies"
         SET "status" = 'LOANED', "condition" = $2, "current_location_id" = NULL, "updated_at" = NOW()
         WHERE "copy_id" = $1`,
        [copy.copy_id, before.condition],
      );
      // Also lets the real return send its message later: the key is one per loan.
      await manager.query(`DELETE FROM "notifications" WHERE "dedupe_key" = $1`, [`notif-return-${loanId}`]);
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'UNDO_RETURN',
          entityType: 'LOAN',
          entityId: loanId,
          newValue: { barcode: copy.barcode, status: before.loanStatus },
        },
        manager,
      );
      return { undone: true };
    });
  }
}
