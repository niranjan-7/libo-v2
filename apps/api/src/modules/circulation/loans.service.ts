import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';
import { planLoanDays, requireCurrentPlan } from './member-plan';
import { CirculationPolicyService } from './circulation-policy.service';
import { extractRow } from './circulation-sql';
import { releaseCopy } from './release-copy';
import { audienceSql } from '../catalog/book-audience';
import { completeChallenges, completionNotice } from '../challenges/challenge-progress';
import { gotWorse, recordCondition } from '../copy-care/copy-history';
import { requireAllowedBook } from '../family/family-rules';
import { hasOpenReplacement, raiseReplacement } from '../copy-care/raise-replacement';
import { creditReturnedBook } from '../fines/fine-events';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { formatLibraryDate } from '../../common/library-date';
import { RenewalFacts, renewalFor } from './loan-renewal';
import {
  CheckoutResponse,
  LoanDto,
  ReturnResponse,
  ReservationDto,
  LoanStatus,
  ReservationStatus,
  CopyStatus,
  CopyCondition,
} from '@library/contracts';
import {
  CheckoutDto,
  ReturnDto,
  LoansQueryDto,
} from './dto/circulation.dto';

/** Columns renewalFor needs, for a query over "loans" l joined to its "book_copies" c. */
const RENEWAL_FACTS = `
  EXISTS (
    SELECT 1 FROM "reservations" w
    WHERE w.library_id = l.library_id AND w.edition_id = c.edition_id AND w.status = 'WAITLISTED'
  ) as "othersWaiting",
  (
    SELECT COALESCE(SUM(f.outstanding_amount), 0) FROM "fines" f
    WHERE f.library_id = l.library_id AND f.reader_user_id = l.reader_user_id
      AND f.status IN ('UNPAID', 'PARTIALLY_PAID')
  ) as "unpaidFines"`;

const isOut = (status: string) => status === LoanStatus.ACTIVE || status === LoanStatus.OVERDUE;

const renewalFacts = (row: any): RenewalFacts => ({
  dueAt: new Date(row.due_at),
  overdue: row.status === LoanStatus.OVERDUE || new Date(row.due_at).getTime() < Date.now(),
  renewalsUsed: row.extension_count,
  othersWaiting: row.othersWaiting,
  unpaidFines: parseFloat(row.unpaidFines),
});

/**
 * Checkouts, returns, renewals and loan lists.
 */
@Injectable()
export class LoansService {
  private readonly logger = new Logger(LoansService.name);

  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  /**
   * Atomically checks out a physical copy.
   * Concurrency guarantee: Uses SELECT ... FOR UPDATE on book_copies so two requests
   * cannot check out the same physical item simultaneously.
   * If a linked reservation exists, it is atomically fulfilled.
   */
  async checkout(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: CheckoutDto,
    { selfCheckout = false }: { selfCheckout?: boolean } = {},
  ): Promise<CheckoutResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const policy = await this.policyService.forReader(manager, libraryId, dto.readerUserId);
      await requireCurrentPlan(manager, policy, libraryId);

      // 1. Check reader's active loan limit
      const activeCountRes = await manager.query(
        `SELECT COUNT(*) as count FROM "loans"
         WHERE "library_id" = $1 AND "reader_user_id" = $2 AND "status" IN ('ACTIVE', 'OVERDUE')`,
        [libraryId, dto.readerUserId],
      );
      const activeCount = parseInt(activeCountRes[0]?.count || '0', 10);
      if (activeCount >= policy.maxActiveLoans) {
        throw new BadRequestException(
          `Reader active loan limit (${policy.maxActiveLoans}) reached. Cannot checkout additional books.`,
        );
      }

      // 2. Lock Copy using SELECT ... FOR UPDATE
      const copyRows = await manager.query(
        `SELECT
          c.*,
          e.book_id as "bookId",
          e.edition_label as "editionLabel",
          e.format,
          b.title as "bookTitle",
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName"
         FROM "book_copies" c
         JOIN "book_editions" e ON e.edition_id = c.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         WHERE c.library_id = $1 AND c.barcode = $2
         FOR UPDATE`,
        [libraryId, dto.barcode.trim()],
      );

      if (copyRows.length === 0) {
        throw new NotFoundException(`Physical copy with barcode '${dto.barcode}' not found in this library`);
      }
      const copy = copyRows[0];
      await requireAllowedBook(manager, audienceSql('b'), policy, copy.bookId);

      // 3. Status checks on copy
      if (copy.status === CopyStatus.LOANED) {
        throw new ConflictException(`Copy '${dto.barcode}' is already checked out on loan`);
      }
      if (copy.status === CopyStatus.IN_TRANSIT) throw this.inTransit(copy.barcode);
      if (copy.reference_only) {
        throw new BadRequestException(`"${copy.bookTitle}" (${copy.barcode}) can only be read in the library, so it can't be borrowed.`);
      }
      if ([CopyStatus.LOST, CopyStatus.DAMAGED, CopyStatus.WITHDRAWN].includes(copy.status)) {
        throw new BadRequestException(`Copy '${dto.barcode}' is currently ${copy.status} and cannot be checked out`);
      }

      // 4. Check holds & conflicting allocations
      let linkedReservationId: string | null = null;

      if (copy.status === CopyStatus.ON_HOLD) {
        // Find who holds this copy
        const holdRows = await manager.query(
          `SELECT * FROM "reservations"
           WHERE "assigned_copy_id" = $1 AND "status" IN ('ALLOCATED', 'READY_FOR_PICKUP')
           FOR UPDATE`,
          [copy.copy_id],
        );

        if (holdRows.length > 0) {
          const activeHold = holdRows[0];
          if (activeHold.reader_user_id !== dto.readerUserId) {
            throw new ConflictException(`Copy '${dto.barcode}' is reserved on hold for another reader`);
          }
          linkedReservationId = activeHold.reservation_id;
        }
      }

      // If dto specified reservationId, verify it
      if (dto.reservationId) {
        const resRows = await manager.query(
          `SELECT * FROM "reservations"
           WHERE "reservation_id" = $1 AND "library_id" = $2
           FOR UPDATE`,
          [dto.reservationId, libraryId],
        );
        if (resRows.length === 0) {
          throw new NotFoundException(`Reservation '${dto.reservationId}' not found`);
        }
        if (resRows[0].reader_user_id !== dto.readerUserId) {
          throw new BadRequestException('Reservation does not belong to the checkout reader');
        }
        linkedReservationId = dto.reservationId;
      } else if (!linkedReservationId) {
        // Check if reader has an active reservation for this edition
        const readerHolds = await manager.query(
          `SELECT "reservation_id" FROM "reservations"
           WHERE "library_id" = $1 AND "reader_user_id" = $2 AND "edition_id" = $3
             AND "status" IN ('ALLOCATED', 'READY_FOR_PICKUP', 'WAITLISTED')
           ORDER BY "created_at" ASC
           LIMIT 1
           FOR UPDATE`,
          [libraryId, dto.readerUserId, copy.edition_id],
        );
        if (readerHolds.length > 0) {
          linkedReservationId = readerHolds[0].reservation_id;
        }
      }

      // 5. Create Loan Record
      const calendar = await loadLibraryCalendar(manager, libraryId);
      const intendedDueAt = new Date(Date.now() + policy.loanPeriodDays * 24 * 60 * 60 * 1000);
      const dueAt = calendar.nextOpen(intendedDueAt);
      const policySnapshot = {
        loanPeriodDays: policy.loanPeriodDays,
        maxExtensions: policy.maxExtensions,
        dailyOverdueFineRate: policy.dailyOverdueFineRate,
        currencyCode: policy.currencyCode,
      };

      const newLoan = extractRow(
        await manager.query(
          `INSERT INTO "loans" (
            "library_id", "copy_id", "reader_user_id", "reservation_id", "checked_out_by_user_id",
            "checked_out_at", "due_at", "status", "extension_count", "policy_snapshot", "intended_due_at", "plan_id"
          ) VALUES ($1, $2, $3, $4, $5, NOW(), $6, 'ACTIVE', 0, $7, $8, $9)
          RETURNING *`,
          [
            libraryId,
            copy.copy_id,
            dto.readerUserId,
            linkedReservationId,
            staffUserId,
            dueAt.toISOString(),
            JSON.stringify(policySnapshot),
            intendedDueAt.toISOString(),
            policy.plan?.planId ?? null,
          ],
        ),
      );

      // 6. Update Copy status to LOANED
      await manager.query(
        `UPDATE "book_copies"
         SET "status" = 'LOANED', "condition" = COALESCE($2, "condition"), "current_location_id" = NULL, "updated_at" = NOW()
         WHERE "copy_id" = $1`,
        [copy.copy_id, dto.condition ?? null],
      );
      const conditionEntryId = await this.logCondition(manager, copy, staffUserId, newLoan.loan_id, dto);

      // 7. Fulfill linked reservation if present
      let reservationBefore: Record<string, any> | null = null;
      if (linkedReservationId) {
        [reservationBefore] = await manager.query(
          `SELECT "reservation_id" as "reservationId", "status", "assigned_copy_id" as "assignedCopyId"
           FROM "reservations" WHERE "reservation_id" = $1`,
          [linkedReservationId],
        );
        await manager.query(
          `UPDATE "reservations"
           SET "status" = 'FULFILLED', "fulfilled_at" = NOW(), "assigned_copy_id" = $1
           WHERE "reservation_id" = $2`,
          [copy.copy_id, linkedReservationId],
        );
      }
      const releasedCopy = await this.releaseUnusedCopy(manager, libraryId, reservationBefore, copy.copy_id);

      // Someone has met their blind date.
      await manager.query(`UPDATE "blind_dates" SET "taken_at" = NOW() WHERE "copy_id" = $1 AND "taken_at" IS NULL`, [copy.copy_id]);

      // The book has left the reader's want-to-read list: they have it now.
      const wished = extractRow(
        await manager.query(
          `DELETE FROM "wishlist_items" WHERE "library_id" = $1 AND "user_id" = $2 AND "book_id" = $3 RETURNING *`,
          [libraryId, dto.readerUserId, copy.bookId],
        ),
      );

      // 8. Notifications and Audit Logging
      if (this.notificationsService) {
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: dto.readerUserId,
            libraryId,
            eventType: 'LOAN_CHECKED_OUT',
            title: `Book Checked Out: ${copy.bookTitle}`,
            body: `You checked out "${copy.bookTitle}" (${copy.barcode}). Due on ${formatLibraryDate(dueAt, calendar.timeZone)}.`,
            dedupeKey: `notif-loan-${newLoan.loan_id}`,
            payload: {
              loanId: newLoan.loan_id,
              barcode: copy.barcode,
              dueAt: dueAt.toISOString(),
              // For undoing the checkout. Kept here, not in the audit log: only the reader may see their list.
              ...(wished.book_id
                ? { wishlist: { bookId: wished.book_id, waiting: wished.waiting, createdAt: wished.created_at } }
                : {}),
            },
          },
          manager,
        );
      }

      if (this.auditService) {
        await this.auditService.log(
          organizationId,
          {
            libraryId,
            actorUserId: staffUserId,
            action: 'CHECKOUT_BOOK',
            entityType: 'LOAN',
            entityId: newLoan.loan_id,
            // What DeskUndoService puts back
            oldValue: {
              copyStatus: copy.status,
              copyLocationId: copy.current_location_id,
              condition: copy.condition,
              reservation: reservationBefore,
              releasedCopy,
            },
            newValue: {
              readerUserId: dto.readerUserId,
              barcode: copy.barcode,
              dueAt: dueAt.toISOString(),
              ...(selfCheckout ? { selfCheckout } : {}),
            },
          },
          manager,
        );
      }

      this.logger.log(
        `Loan created: copy ${dto.barcode} checked out to reader ${dto.readerUserId}. Due: ${dueAt.toISOString()}`,
      );

      return {
        loanId: newLoan.loan_id,
        libraryId,
        copyId: copy.copy_id,
        readerUserId: dto.readerUserId,
        reservationId: linkedReservationId,
        barcode: copy.barcode,
        bookTitle: copy.bookTitle,
        authorName: copy.authorName,
        editionLabel: copy.editionLabel,
        format: copy.format,
        checkedOutAt: new Date(newLoan.checked_out_at).toISOString(),
        dueAt: new Date(newLoan.due_at).toISOString(),
        returnedAt: null,
        status: LoanStatus.ACTIVE,
        extensionCount: 0,
        isOverdue: false,
        policySnapshot,
        conditionEntryId,
      };
    });
  }

  private logCondition(
    manager: EntityManager,
    copy: { library_id: string; copy_id: string; condition: CopyCondition },
    actorUserId: string,
    loanId: string | undefined,
    seen: { condition?: CopyCondition; conditionNote?: string; recordCondition?: boolean },
  ) {
    return recordCondition(manager, {
      libraryId: copy.library_id,
      copyId: copy.copy_id,
      actorUserId,
      from: copy.condition,
      to: seen.condition ?? copy.condition,
      loanId,
      note: seen.conditionNote,
      always: seen.recordCondition,
    });
  }

  private inTransit(barcode: string) {
    return new ConflictException(`${barcode} is on its way to another branch. Receive or cancel it under Branch Transfers.`);
  }

  /**
   * A reader with a hold may take a different copy than the one set aside for them.
   * That one goes to the next reader waiting, or back on the shelf.
   */
  private async releaseUnusedCopy(
    manager: EntityManager,
    libraryId: string,
    hold: Record<string, any> | null,
    takenCopyId: string,
  ) {
    if (!hold?.assignedCopyId || hold.assignedCopyId === takenCopyId) return null;
    const [unused] = await manager.query(
      `SELECT * FROM "book_copies" WHERE "copy_id" = $1 AND "status" = 'ON_HOLD' FOR UPDATE`,
      [hold.assignedCopyId],
    );
    if (!unused) return null;
    const next = await releaseCopy(manager, { copyId: unused.copy_id, editionId: unused.edition_id, libraryId });
    return {
      copyId: unused.copy_id,
      locationId: unused.current_location_id,
      nextReservationId: next?.reservation_id ?? null,
    };
  }

  /**
   * Atomically returns a loaned copy.
   * Closes the loan, updates condition, and checks if next FIFO reservation is waiting.
   * If a waitlist reservation exists, allocates copy to it (ON_HOLD).
   * Otherwise releases copy to AVAILABLE.
   */
  async returnCopy(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: ReturnDto,
  ): Promise<ReturnResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // 1. Lock Copy FOR UPDATE
      const copyRows = await manager.query(
        `SELECT
          c.*,
          e.book_id as "bookId",
          e.edition_label as "editionLabel",
          e.format,
          b.title as "bookTitle",
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName"
         FROM "book_copies" c
         JOIN "book_editions" e ON e.edition_id = c.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         WHERE c.library_id = $1 AND c.barcode = $2
         FOR UPDATE`,
        [libraryId, dto.barcode.trim()],
      );

      if (copyRows.length === 0) {
        throw new NotFoundException(`Physical copy with barcode '${dto.barcode}' not found in this library`);
      }
      const copy = copyRows[0];

      if (copy.status === CopyStatus.IN_TRANSIT) throw this.inTransit(copy.barcode);

      // 2. Lock active loan FOR UPDATE
      const loanRows = await manager.query(
        `SELECT * FROM "loans"
         WHERE "library_id" = $1 AND "copy_id" = $2 AND "status" IN ('ACTIVE', 'OVERDUE')
         FOR UPDATE`,
        [libraryId, copy.copy_id],
      );

      let closedLoan: LoanDto | undefined;

      if (loanRows.length > 0) {
        const activeLoan = loanRows[0];
        const updatedLoan = extractRow(
          await manager.query(
            `UPDATE "loans"
             SET "status" = 'RETURNED', "returned_at" = NOW(),
                 "in_reader_history" = COALESCE(
                   (SELECT p."keep_history" FROM "reading_preferences" p WHERE p."user_id" = "loans"."reader_user_id"),
                   TRUE
                 )
             WHERE "loan_id" = $1
             RETURNING *`,
            [activeLoan.loan_id],
          ),
        );

        closedLoan = {
          loanId: updatedLoan.loan_id,
          libraryId,
          copyId: copy.copy_id,
          readerUserId: updatedLoan.reader_user_id,
          reservationId: updatedLoan.reservation_id,
          barcode: copy.barcode,
          bookTitle: copy.bookTitle,
          authorName: copy.authorName,
          editionLabel: copy.editionLabel,
          format: copy.format,
          checkedOutAt: new Date(updatedLoan.checked_out_at).toISOString(),
          dueAt: new Date(updatedLoan.due_at).toISOString(),
          returnedAt: new Date(updatedLoan.returned_at).toISOString(),
          status: LoanStatus.RETURNED,
          extensionCount: updatedLoan.extension_count,
          isOverdue: false,
        };
      }

      // 3. Update Condition if specified
      if (dto.condition) {
        await manager.query(
          `UPDATE "book_copies" SET "condition" = $1, "updated_at" = NOW() WHERE "copy_id" = $2`,
          [dto.condition, copy.copy_id],
        );
      }

      const loanId = closedLoan?.loanId;
      const conditionEntryId = await this.logCondition(manager, copy, staffUserId, loanId, dto);
      const replacementId =
        dto.requestReplacement && !(await hasOpenReplacement(manager, copy.copy_id))
          ? await raiseReplacement(manager, copy, {
              libraryId,
              actorUserId: staffUserId,
              reason: (dto.condition ?? copy.condition) === CopyCondition.DAMAGED ? 'DAMAGED' : 'WORN',
              source: 'RETURN',
              loanId,
            })
          : null;
      const credit = closedLoan
        ? await creditReturnedBook(manager, {
            libraryId,
            readerUserId: closedLoan.readerUserId!,
            bookId: copy.bookId,
            loanId: closedLoan.loanId,
            today: (await loadLibraryCalendar(manager, libraryId)).localDate(new Date()),
          })
        : null;

      // 4. Set it aside for the next reader waiting, or put it back on the shelf
      const allocatedRes = await releaseCopy(manager, {
        copyId: copy.copy_id,
        editionId: copy.edition_id,
        libraryId,
      });
      const finalCopyStatus = allocatedRes ? CopyStatus.ON_HOLD : CopyStatus.AVAILABLE;
      let nextReservation: ReservationDto | undefined;
      if (allocatedRes) {
        nextReservation = {
          reservationId: allocatedRes.reservation_id,
          libraryId,
          readerUserId: allocatedRes.reader_user_id,
          editionId: allocatedRes.edition_id,
          bookTitle: copy.bookTitle,
          authorName: copy.authorName,
          editionLabel: copy.editionLabel,
          assignedCopyId: copy.copy_id,
          assignedBarcode: copy.barcode,
          status: ReservationStatus.ALLOCATED,
          createdAt: new Date(allocatedRes.created_at).toISOString(),
          allocatedAt: new Date(allocatedRes.allocated_at).toISOString(),
          readyAt: null,
          pickupDeadlineAt: null,
          fulfilledAt: null,
          cancelledAt: null,
        };
      }

      this.logger.log(
        `Copy ${dto.barcode} returned. Final status: ${finalCopyStatus}. Next hold: ${nextReservation ? nextReservation.reservationId : 'none'}`,
      );

      // Notifications and Audit Logging
      if (closedLoan) {
        if (this.notificationsService) {
          await this.notificationsService.createNotification(
            organizationId,
            {
              userId: closedLoan.readerUserId!,
              libraryId,
              eventType: 'LOAN_RETURNED',
              title: `Book Returned: ${closedLoan.bookTitle}`,
              body: `You returned "${closedLoan.bookTitle}" (${closedLoan.barcode}). Thank you! Want to keep a quote or note from it? You can on the book's page.${credit ? ` ${credit.eventName}: ${credit.amount.toFixed(2)} came off your fines.` : ''}`,
              dedupeKey: `notif-return-${closedLoan.loanId}`,
              payload: { loanId: closedLoan.loanId, bookId: copy.bookId, barcode: closedLoan.barcode, returnedAt: closedLoan.returnedAt },
            },
            manager,
          );
        }
        for (const done of await completeChallenges(manager, { libraryId, readerUserId: closedLoan.readerUserId! })) {
          await this.notificationsService?.createNotification(organizationId, completionNotice(done, libraryId), manager);
        }

        if (this.auditService) {
          await this.auditService.log(
            organizationId,
            {
              libraryId,
              actorUserId: staffUserId,
              action: 'RETURN_BOOK',
              entityType: 'LOAN',
              entityId: closedLoan.loanId,
              // What DeskUndoService puts back
              oldValue: {
                loanStatus: loanRows[0].status,
                inReaderHistory: loanRows[0].in_reader_history,
                condition: copy.condition,
                nextReservationId: nextReservation?.reservationId ?? null,
                replacementId,
                credit,
              },
              newValue: { barcode: copy.barcode, condition: dto.condition, nextStatus: finalCopyStatus },
            },
            manager,
          );
        }
      }

      const worse = closedLoan && dto.condition && gotWorse(copy.condition, dto.condition);
      const { damageFee } = worse
        ? await this.policyService.getCirculationPolicyWithManager(manager, libraryId)
        : { damageFee: 0 };
      return {
        loan: closedLoan,
        copyId: copy.copy_id,
        copyStatus: finalCopyStatus,
        nextReservation,
        conditionEntryId,
        damageFee: damageFee || null,
      };
    });
  }

  /**
   * Renews a loan for a full loan period from today. Readers follow the library's
   * rules (see renewalFor); staff may renew any other reader's loan regardless of them.
   */
  async extendLoan(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    loanId: string,
    { asStaff = false, forReader = actorUserId }: { asStaff?: boolean; /** A child the caller looks after */ forReader?: string } = {},
  ): Promise<LoanDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // 1. Lock the loan
      const loanRows = await manager.query(
        `SELECT
          l.*,
          c.barcode,
          c.edition_id as "editionId",
          e.edition_label as "editionLabel",
          e.format,
          b.title as "bookTitle",
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName",
          ${RENEWAL_FACTS}
         FROM "loans" l
         JOIN "book_copies" c ON c.copy_id = l.copy_id
         JOIN "book_editions" e ON e.edition_id = c.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         WHERE l.library_id = $1 AND l.loan_id = $2
         FOR UPDATE OF l`,
        [libraryId, loanId],
      );

      if (loanRows.length === 0) {
        throw new NotFoundException(`Loan '${loanId}' not found`);
      }
      const loan = loanRows[0];
      const ownLoan = loan.reader_user_id === forReader;
      const policy = await this.policyService.forReader(manager, libraryId, loan.reader_user_id);

      if (!asStaff && !ownLoan) {
        throw new ForbiddenException('Access denied: You can only extend your own loans');
      }
      if (!isOut(loan.status)) {
        throw new BadRequestException(`Cannot extend loan: status is ${loan.status}`);
      }

      const calendar = await loadLibraryCalendar(manager, libraryId);
      const renewal = renewalFor(renewalFacts(loan), policy, calendar, new Date());
      const overridden = asStaff && !ownLoan && !renewal.allowed;
      if (!renewal.allowed && !overridden) {
        throw new ConflictException(renewal.reason);
      }
      const newDueAt = new Date(renewal.dueAt);
      if (newDueAt <= new Date(loan.due_at)) {
        throw new BadRequestException('This loan is already due later than a renewal made today would be.');
      }

      const updatedLoan = extractRow(
        await manager.query(
          `UPDATE "loans"
           SET "extension_count" = "extension_count" + 1,
               "due_at" = $1,
               "intended_due_at" = NOW() + make_interval(days => $3),
               "status" = 'ACTIVE'
           WHERE "loan_id" = $2
           RETURNING *`,
          [newDueAt.toISOString(), loanId, policy.loanPeriodDays],
        ),
      );

      this.logger.log(
        `Loan ${loanId} renewed. New due date: ${newDueAt.toISOString()}`,
      );

      if (this.notificationsService) {
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: updatedLoan.reader_user_id,
            libraryId,
            eventType: 'LOAN_EXTENDED',
            title: `Loan Extended: ${loan.bookTitle}`,
            body: `Your loan for "${loan.bookTitle}" has been extended. New due date is ${formatLibraryDate(newDueAt, calendar.timeZone)}.`,
            dedupeKey: `notif-loan-extend-${loan.loan_id}-${updatedLoan.extension_count}`,
            payload: {
              loanId: loan.loan_id,
              newDueAt: newDueAt.toISOString(),
              extensionCount: updatedLoan.extension_count,
            },
          },
          manager,
        );
      }

      if (this.auditService) {
        await this.auditService.log(
          organizationId,
          {
            libraryId,
            actorUserId,
            action: 'EXTEND_LOAN',
            entityType: 'LOAN',
            entityId: loan.loan_id,
            newValue: {
              newDueAt: newDueAt.toISOString(),
              extensionCount: updatedLoan.extension_count,
              // Staff renewed it although the reader couldn't have.
              ...(overridden ? { overrode: renewal.reason } : {}),
            },
          },
          manager,
        );
      }

      return {
        loanId: updatedLoan.loan_id,
        libraryId,
        copyId: loan.copy_id,
        readerUserId: updatedLoan.reader_user_id,
        reservationId: updatedLoan.reservation_id,
        barcode: loan.barcode,
        bookTitle: loan.bookTitle,
        authorName: loan.authorName,
        editionLabel: loan.editionLabel,
        format: loan.format,
        checkedOutAt: new Date(updatedLoan.checked_out_at).toISOString(),
        dueAt: new Date(updatedLoan.due_at).toISOString(),
        returnedAt: null,
        status: LoanStatus.ACTIVE,
        extensionCount: updatedLoan.extension_count,
        isOverdue: false,
      };
    });
  }

  /**
   * Queries loans for the circulation desk or reader dashboard.
   */
  async getLoans(
    organizationId: string,
    libraryId: string,
    query: LoansQueryDto,
  ): Promise<{ items: LoanDto[]; total: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    const { readerUserId, status, search, limit = 50, offset = 0 } = query;
    const where = [`l.library_id = $1`];
    const params: any[] = [libraryId];
    let pIdx = 2;

    if (readerUserId) {
      params.push(readerUserId);
      where.push(`l.reader_user_id = $${pIdx}`);
      pIdx++;
    }

    // The daily sweep moves late loans from ACTIVE to OVERDUE, so the filters follow what the desk means:
    // ACTIVE is every loan still out (overdue included) and OVERDUE is every loan past its due date,
    // whether or not the sweep has run yet. These match getCirculationStats.
    if (status === LoanStatus.ACTIVE) {
      where.push(`l.status IN ('ACTIVE', 'OVERDUE')`);
    } else if (status === LoanStatus.OVERDUE) {
      where.push(`(l.status = 'OVERDUE' OR (l.status = 'ACTIVE' AND l.due_at < NOW()))`);
    } else if (status) {
      params.push(status);
      where.push(`l.status = $${pIdx}`);
      pIdx++;
    }

    if (query.dueToday) {
      where.push(
        `l.status IN ('ACTIVE', 'OVERDUE') AND EXISTS (
           SELECT 1 FROM "libraries" lib WHERE lib.library_id = l.library_id
             AND (l.due_at AT TIME ZONE lib.timezone)::date = (NOW() AT TIME ZONE lib.timezone)::date)`,
      );
    }

    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      where.push(`(
        LOWER(c.barcode) LIKE $${pIdx} OR
        LOWER(b.title) LIKE $${pIdx}
      )`);
      pIdx++;
    }

    const baseSql = `
      FROM "loans" l
      JOIN "book_copies" c ON c.copy_id = l.copy_id
      JOIN "book_editions" e ON e.edition_id = c.edition_id
      JOIN "books" b ON b.book_id = e.book_id
      LEFT JOIN "reader_profiles" rp ON rp.user_id = l.reader_user_id
      WHERE ${where.join(' AND ')}
    `;

    const countRes = await tenantDs.query(`SELECT COUNT(*) as total ${baseSql}`, params);
    const total = parseInt(countRes[0]?.total || '0', 10);

    const selectSql = `
      SELECT
        l.*,
        c.barcode,
        e.edition_label as "editionLabel",
        e.format,
        b.title as "bookTitle",
        rp.display_name as "readerName",
        (
          SELECT a.name FROM "authors" a
          JOIN "book_authors" ba ON ba.author_id = a.author_id
          WHERE ba.book_id = b.book_id
          LIMIT 1
        ) as "authorName",
        ${RENEWAL_FACTS}
      ${baseSql}
      ORDER BY (l.status IN ('ACTIVE', 'OVERDUE')) DESC, l.due_at ASC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;

    params.push(limit, offset);
    const rows = await tenantDs.query(selectSql, params);

    const now = Date.now();
    const anyOut = rows.some((r: any) => isOut(r.status));
    const [policy, calendar, loanDays] = anyOut
      ? await Promise.all([
          this.policyService.getCirculationPolicyWithManager(tenantDs.manager, libraryId),
          loadLibraryCalendar(tenantDs, libraryId),
          planLoanDays(tenantDs, libraryId, [...new Set<string>(rows.map((r: any) => r.reader_user_id).filter(Boolean))]),
        ])
      : [];
    const items: LoanDto[] = rows.map((r: any) => ({
      loanId: r.loan_id,
      libraryId: r.library_id,
      copyId: r.copy_id,
      readerUserId: r.reader_user_id,
      reservationId: r.reservation_id,
      barcode: r.barcode,
      bookTitle: r.bookTitle,
      authorName: r.authorName,
      editionLabel: r.editionLabel,
      format: r.format,
      checkedOutAt: new Date(r.checked_out_at).toISOString(),
      dueAt: new Date(r.due_at).toISOString(),
      returnedAt: r.returned_at ? new Date(r.returned_at).toISOString() : null,
      status: r.status as LoanStatus,
      extensionCount: r.extension_count,
      readerName: r.readerName || undefined,
      isOverdue:
        r.status === LoanStatus.OVERDUE || (r.status === LoanStatus.ACTIVE && new Date(r.due_at).getTime() < now),
      renewal:
        policy && calendar && isOut(r.status)
          ? renewalFor(
              renewalFacts(r),
              { ...policy, loanPeriodDays: loanDays?.get(r.reader_user_id) ?? policy.loanPeriodDays },
              calendar,
              new Date(now),
            )
          : undefined,
    }));

    return { items, total };
  }

}
