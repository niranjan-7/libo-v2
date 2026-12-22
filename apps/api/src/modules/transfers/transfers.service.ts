import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  BranchAvailabilityDto,
  BranchCopiesDto,
  CopyStatus,
  NotificationChannel,
  ReceiveTransferResponse,
  ReservationStatus,
  SendHereResponse,
  TransferDto,
  TransferStatus,
  TransfersResponse,
} from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { releaseCopy } from '../circulation/release-copy';
import { ReservationsService } from '../circulation/reservations.service';
import { addCopyHistory } from '../copy-care/copy-history';
import { hasOpenReplacement } from '../copy-care/raise-replacement';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AvailabilityQueryDto, ReceiveTransferDto, RequestTransferDto, SendCopyDto } from './transfers.dto';

const MAX_LISTED = 200;

interface TransferRow {
  transfer_id: string;
  from_library_id: string;
  to_library_id: string;
  edition_id: string;
  copy_id: string | null;
  barcode: string | null;
  status: TransferStatus;
}

/**
 * Copies moving from one branch to another for good. Staff act only for their own
 * end: the receiving branch asks and receives, the sending branch sends. Until it
 * is received the copy belongs to the sending branch, with the status IN_TRANSIT.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly reservationsService: ReservationsService,
  ) {}

  async list(organizationId: string, libraryId: string, show: 'open' | 'closed'): Promise<TransfersResponse> {
    const { manager } = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [items, branches] = await Promise.all([
      this.select(
        manager,
        libraryId,
        `$1 IN (t."from_library_id", t."to_library_id")
           AND t."status" IN (${show === 'open' ? `'REQUESTED', 'IN_TRANSIT'` : `'RECEIVED', 'CANCELLED'`})
         ORDER BY t."updated_at" DESC`,
      ),
      manager.query(
        `SELECT "library_id" AS "libraryId", "name" FROM "libraries"
         WHERE "library_id" <> $1 AND "status" = 'ACTIVE' ORDER BY "name"`,
        [libraryId],
      ),
    ]);
    return { items, branches };
  }

  /** Where else a book, or one edition of it, is on the shelf, leaving out copies already asked for. */
  async availability(organizationId: string, libraryId: string, of: AvailabilityQueryDto): Promise<BranchAvailabilityDto[]> {
    const id = of.editionId ?? of.bookId;
    if (!id) throw new BadRequestException('Say which book.');
    const { manager } = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.spare(manager, `e."${of.editionId ? 'edition_id' : 'book_id'}" = $1 AND l."library_id" <> $2`, [id, libraryId]);
  }

  /** The same for readers, by branch, with whether they could collect a hold there. */
  async branchesWith(organizationId: string, libraryId: string, userId: string, bookId: string): Promise<BranchCopiesDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const memberships = await db.query(`SELECT "library_id" FROM "library_memberships" WHERE "user_id" = $1 AND "status" = 'ACTIVE'`, [userId]);
    const memberOf = new Set(memberships.map((m: { library_id: string }) => m.library_id));
    const branches = new Map<string, BranchCopiesDto>();
    for (const { libraryName, libraryId: id, ...edition } of await this.availability(organizationId, libraryId, { bookId })) {
      const branch = branches.get(id) ?? { libraryId: id, libraryName, member: memberOf.has(id), editions: [] };
      branch.editions.push(edition);
      branches.set(id, branch);
    }
    return [...branches.values()];
  }

  /**
   * A reader's hold here, with the other branch asked to send its copy. The hold counts by itself: if the
   * copy is gone in the meantime, the reader still waits in line here.
   */
  async sendHere(organizationId: string, libraryId: string, userId: string, fromLibraryId: string, editionId: string): Promise<SendHereResponse> {
    const { manager } = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [spare] = fromLibraryId === libraryId ? [] : await this.spare(manager, `e."edition_id" = $1 AND l."library_id" = $2`, [editionId, fromLibraryId]);
    if (!spare) throw new ConflictException('That branch has no copy to spare any more.');
    const hold = await this.reservationsService.createReservation(organizationId, libraryId, userId, { editionId });
    if (hold.status !== ReservationStatus.WAITLISTED) return { hold, asked: false }; // there was one here after all
    try {
      await this.request(organizationId, libraryId, userId, { editionId, fromLibraryId, reservationId: hold.reservationId });
      return { hold, asked: true };
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
      return { hold, asked: false };
    }
  }

  /** Asks another branch for a copy, on its own or for a hold here. */
  async request(organizationId: string, libraryId: string, actorUserId: string, dto: RequestTransferDto): Promise<TransferDto> {
    return this.transaction(organizationId, async (manager) => {
      // One request at a time per branch, so two can't both be promised its last copy.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`transfers:${dto.fromLibraryId}`]);
      if (dto.fromLibraryId === libraryId) throw new BadRequestException('Choose another branch.');
      const [spare] = await this.spare(manager, `e."edition_id" = $1 AND l."library_id" = $2`, [dto.editionId, dto.fromLibraryId]);
      if (!spare) throw new ConflictException('That branch has no copy to spare any more.');
      if (dto.reservationId) {
        const [hold] = await manager.query(
          `SELECT "status", EXISTS (
             SELECT 1 FROM "copy_transfers" t
             WHERE t."reservation_id" = r."reservation_id" AND t."status" IN ('REQUESTED', 'IN_TRANSIT')
           ) AS "asked"
           FROM "reservations" r WHERE "reservation_id" = $1 AND "library_id" = $2 AND "edition_id" = $3 FOR UPDATE`,
          [dto.reservationId, libraryId, dto.editionId],
        );
        if (hold?.status !== 'WAITLISTED') throw new ConflictException('This hold is no longer waiting for a copy.');
        if (hold.asked) throw new ConflictException('A copy has already been asked for.');
      }
      const [row] = await manager.query(
        `INSERT INTO "copy_transfers" ("from_library_id", "to_library_id", "edition_id", "reservation_id", "note", "created_by_user_id")
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING "transfer_id"`,
        [dto.fromLibraryId, libraryId, dto.editionId, dto.reservationId ?? null, dto.note || null, actorUserId],
      );
      return this.done(manager, organizationId, libraryId, actorUserId, row.transfer_id, 'REQUESTED');
    });
  }

  /** Sends a copy without having been asked. */
  async sendCopy(organizationId: string, libraryId: string, actorUserId: string, dto: SendCopyDto): Promise<TransferDto> {
    return this.transaction(organizationId, async (manager) => {
      if (dto.toLibraryId === libraryId) throw new BadRequestException('Choose another branch.');
      const [branch] = await manager.query(`SELECT 1 FROM "libraries" WHERE "library_id" = $1 AND "status" = 'ACTIVE'`, [dto.toLibraryId]);
      if (!branch) throw new NotFoundException('That branch no longer exists.');
      const copy = await this.takeOffShelf(manager, libraryId, dto.barcode);
      const [row] = await manager.query(
        `INSERT INTO "copy_transfers"
           ("from_library_id", "to_library_id", "edition_id", "copy_id", "barcode", "status", "note", "created_by_user_id")
         VALUES ($1, $2, $3, $4, $5, 'IN_TRANSIT', $6, $7) RETURNING "transfer_id"`,
        [libraryId, dto.toLibraryId, copy.edition_id, copy.copy_id, copy.barcode, dto.note || null, actorUserId],
      );
      return this.done(manager, organizationId, libraryId, actorUserId, row.transfer_id, 'IN_TRANSIT');
    });
  }

  /** Answers a request with the copy just scanned. */
  async send(organizationId: string, libraryId: string, actorUserId: string, transferId: string, barcode: string): Promise<TransferDto> {
    return this.transaction(organizationId, async (manager) => {
      const transfer = await this.lock(manager, libraryId, transferId);
      if (transfer.from_library_id !== libraryId) throw new ForbiddenException('Only the branch that has the book can send it.');
      if (transfer.status !== 'REQUESTED') throw this.movedOn();
      const copy = await this.takeOffShelf(manager, libraryId, barcode, transfer.edition_id);
      await manager.query(
        `UPDATE "copy_transfers" SET "status" = 'IN_TRANSIT', "copy_id" = $2, "barcode" = $3, "updated_at" = NOW()
         WHERE "transfer_id" = $1`,
        [transferId, copy.copy_id, copy.barcode],
      );
      return this.done(manager, organizationId, libraryId, actorUserId, transferId, 'IN_TRANSIT');
    });
  }

  /** The copy joins this branch on the chosen shelf, or goes to the first reader waiting for it here. */
  async receive(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    transferId: string,
    dto: ReceiveTransferDto,
  ): Promise<ReceiveTransferResponse> {
    return this.transaction(organizationId, async (manager) => {
      const transfer = await this.lock(manager, libraryId, transferId);
      if (transfer.to_library_id !== libraryId) throw new ForbiddenException('Only the branch it was sent to can receive it.');
      if (transfer.status !== 'IN_TRANSIT') throw this.movedOn();
      const copy = await this.lockCopy(manager, transfer);
      const [shelf] = await manager.query(
        `SELECT "code" FROM "locations" WHERE "location_id" = $1 AND "library_id" = $2 AND "location_type" = 'SHELF'`,
        [dto.shelfId, libraryId],
      );
      if (!shelf) throw new NotFoundException('That shelf is not in this library.');

      const barcode = dto.barcode ?? copy.barcode;
      const [taken] = await manager.query(
        `SELECT 1 FROM "book_copies" WHERE "library_id" = $1 AND UPPER("barcode") = UPPER($2)`,
        [libraryId, barcode],
      );
      if (taken) {
        throw new ConflictException(`A copy here already has the barcode ${barcode}. Put a new label on this one and enter its barcode.`);
      }
      // created_at is when it joined this library: new-book alerts and weeding go by it.
      await manager.query(
        `UPDATE "book_copies" SET "library_id" = $2, "barcode" = $3, "home_location_id" = $4, "created_at" = NOW() WHERE "copy_id" = $1`,
        [copy.copy_id, libraryId, barcode, dto.shelfId],
      );
      await manager.query(`UPDATE "copy_history" SET "library_id" = $2 WHERE "copy_id" = $1`, [copy.copy_id, libraryId]);
      const hold = await releaseCopy(manager, { copyId: copy.copy_id, editionId: copy.edition_id, libraryId });
      await manager.query(`UPDATE "copy_transfers" SET "status" = 'RECEIVED', "updated_at" = NOW() WHERE "transfer_id" = $1`, [transferId]);
      const result = await this.done(manager, organizationId, libraryId, actorUserId, transferId, 'RECEIVED');
      await addCopyHistory(manager, {
        libraryId,
        copyId: copy.copy_id,
        actorUserId,
        kind: 'TRANSFERRED',
        note: `From ${result.branchName}${barcode === copy.barcode ? '' : `, where it was ${copy.barcode}`}`,
      });
      return { transfer: result, barcode, shelfCode: shelf.code, onHold: !!hold };
    });
  }

  /** Either branch can drop a request. Once sent, only the sender can, by putting the copy back on its shelf. */
  async cancel(organizationId: string, libraryId: string, actorUserId: string, transferId: string, reason: string): Promise<TransferDto> {
    return this.transaction(organizationId, async (manager) => {
      const transfer = await this.lock(manager, libraryId, transferId);
      if (transfer.status === 'IN_TRANSIT') {
        if (transfer.from_library_id !== libraryId) {
          throw new ForbiddenException('It is already on its way. Receive it, or ask the branch that sent it to take it back.');
        }
        const copy = await this.lockCopy(manager, transfer);
        await releaseCopy(manager, { copyId: copy.copy_id, editionId: copy.edition_id, libraryId });
      } else if (transfer.status !== 'REQUESTED') {
        throw this.movedOn();
      }
      await manager.query(
        `UPDATE "copy_transfers" SET "status" = 'CANCELLED', "cancel_reason" = $2, "updated_at" = NOW() WHERE "transfer_id" = $1`,
        [transferId, reason],
      );
      return this.done(manager, organizationId, libraryId, actorUserId, transferId, 'CANCELLED');
    });
  }

  private movedOn() {
    return new ConflictException('This transfer has moved on. Refresh to see where it is.');
  }

  private async takeOffShelf(manager: EntityManager, libraryId: string, barcode: string, editionId?: string) {
    const [copy] = await manager.query(`SELECT * FROM "book_copies" WHERE "library_id" = $1 AND "barcode" = $2 FOR UPDATE`, [
      libraryId,
      barcode,
    ]);
    if (!copy) throw new NotFoundException(`No copy here has the barcode ${barcode}.`);
    if (editionId && copy.edition_id !== editionId) throw new ConflictException(`${barcode} is a different book or edition.`);
    if (copy.status !== CopyStatus.AVAILABLE) {
      throw new ConflictException(`${barcode} can't be sent: it isn't available on the shelf.`);
    }
    if (await hasOpenReplacement(manager, copy.copy_id)) {
      throw new ConflictException(`${barcode} has an open replacement request. Finish or cancel that first.`);
    }
    await manager.query(
      `UPDATE "book_copies" SET "status" = 'IN_TRANSIT', "current_location_id" = NULL, "updated_at" = NOW() WHERE "copy_id" = $1`,
      [copy.copy_id],
    );
    return copy;
  }

  private async lockCopy(manager: EntityManager, transfer: TransferRow) {
    const [copy] = await manager.query(`SELECT * FROM "book_copies" WHERE "copy_id" = $1 FOR UPDATE`, [transfer.copy_id]);
    if (copy?.status !== CopyStatus.IN_TRANSIT) throw this.movedOn();
    return copy;
  }

  private async lock(manager: EntityManager, libraryId: string, transferId: string): Promise<TransferRow> {
    const [row] = await manager.query(
      `SELECT * FROM "copy_transfers" WHERE "transfer_id" = $1 AND $2 IN ("from_library_id", "to_library_id") FOR UPDATE`,
      [transferId, libraryId],
    );
    if (!row) throw new NotFoundException('That transfer no longer exists.');
    return row;
  }

  private spare(manager: EntityManager, where: string, params: string[]): Promise<BranchAvailabilityDto[]> {
    return manager.query(
      `SELECT * FROM (
         SELECT l."library_id" AS "libraryId", l."name" AS "libraryName",
                e."edition_id" AS "editionId", e."edition_label" AS "editionLabel",
                COUNT(*)::int - (
                  SELECT COUNT(*)::int FROM "copy_transfers" t
                  WHERE t."from_library_id" = l."library_id" AND t."edition_id" = e."edition_id" AND t."status" = 'REQUESTED'
                ) AS "available"
         FROM "book_copies" c
         JOIN "book_editions" e ON e."edition_id" = c."edition_id"
         JOIN "libraries" l ON l."library_id" = c."library_id" AND l."status" = 'ACTIVE'
         WHERE c."status" = 'AVAILABLE' AND NOT c."reference_only" AND ${where}
         GROUP BY l."library_id", e."edition_id"
       ) x WHERE "available" > 0 ORDER BY "libraryName", "editionLabel"`,
      params,
    );
  }

  /** Records a step, tells the other branch's librarians, and returns the transfer as this branch sees it. */
  private async done(
    manager: EntityManager,
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    transferId: string,
    status: TransferStatus,
  ): Promise<TransferDto> {
    const [transfer] = await this.select(manager, libraryId, `t."transfer_id" = $2`, [transferId]);
    await this.auditService.log(
      organizationId,
      {
        libraryId,
        actorUserId,
        action: `TRANSFER_${status}`,
        entityType: 'COPY_TRANSFER',
        entityId: transferId,
        newValue: {
          status,
          title: transfer.bookTitle,
          barcode: transfer.barcode,
          [transfer.direction === 'IN' ? 'from' : 'to']: transfer.branchName,
          reason: transfer.cancelReason,
        },
      },
      manager,
    );
    if (status === 'RECEIVED') return transfer;
    const [{ name }] = await manager.query(`SELECT "name" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    const librarians = await manager.query(
      `SELECT "user_id" FROM "library_memberships"
       WHERE "library_id" = $1 AND "role" = 'LIBRARIAN' AND "status" = 'ACTIVE' AND "user_id" <> $2`,
      [transfer.branchId, actorUserId],
    );
    const [title, body] = {
      REQUESTED: [`${name} needs a book`, `${name} has asked you to send "${transfer.bookTitle}".`],
      IN_TRANSIT: [`On its way from ${name}`, `"${transfer.bookTitle}" (${transfer.barcode}) is on its way to you.`],
      CANCELLED: [`Transfer cancelled by ${name}`, `"${transfer.bookTitle}": ${transfer.cancelReason}`],
    }[status];
    for (const { user_id: userId } of librarians) {
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId,
          libraryId: transfer.branchId,
          eventType: `TRANSFER_${status}`,
          title,
          body,
          dedupeKey: `transfer-${transferId}-${status}-${userId}`,
          channels: [NotificationChannel.IN_APP],
        },
        manager,
      );
    }
    return transfer;
  }

  /** $1 is the library looking. */
  private select(manager: EntityManager, libraryId: string, where: string, more: string[] = []): Promise<TransferDto[]> {
    return manager.query(
      `SELECT t."transfer_id" AS "transferId", CASE WHEN t."to_library_id" = $1 THEN 'IN' ELSE 'OUT' END AS "direction",
              t."status", other."library_id" AS "branchId", other."name" AS "branchName",
              b."book_id" AS "bookId", b."title" AS "bookTitle", e."edition_label" AS "editionLabel", t."barcode",
              t."reservation_id" AS "reservationId", t."note", t."cancel_reason" AS "cancelReason",
              t."created_at" AS "createdAt", t."updated_at" AS "updatedAt"
       FROM "copy_transfers" t
       JOIN "libraries" other
         ON other."library_id" = CASE WHEN t."to_library_id" = $1 THEN t."from_library_id" ELSE t."to_library_id" END
       JOIN "book_editions" e ON e."edition_id" = t."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       WHERE ${where} LIMIT ${MAX_LISTED}`,
      [libraryId, ...more],
    );
  }

  private async transaction<T>(organizationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(work);
  }
}
