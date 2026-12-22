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
import { audienceSql } from '../catalog/book-audience';
import { requireAllowedBook } from '../family/family-rules';
import { SYSTEM_ACTOR_ID } from '../../common/system-actor';
import { requireCurrentPlan } from './member-plan';
import { CirculationPolicyService } from './circulation-policy.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { formatLibraryDate } from '../../common/library-date';
import { extractRow } from './circulation-sql';
import { estimateWaitDays, MIN_LOANS_FOR_MEDIAN } from './hold-wait';
import { CirculationPolicyDto, ReservationDto, ReservationStatus } from '@library/contracts';
import {
  CreateReservationDto,
  ReadyForPickupDto,
  ReservationsQueryDto,
} from './dto/circulation.dto';

/**
 * Holds: placing, readying for pickup, cancelling, expiring and listing them.
 */
@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  /**
   * Reader or staff reserves an edition.
   * If an available copy already exists, immediately allocates it (ALLOCATED / ON_HOLD).
   * Otherwise queues the reader in the FIFO waitlist (WAITLISTED).
   */
  async createReservation(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    dto: CreateReservationDto,
  ): Promise<ReservationDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const targetUserId = dto.readerUserId || actorUserId;
      const policy = await this.policyService.forReader(manager, libraryId, targetUserId);
      await requireCurrentPlan(manager, policy, libraryId);

      // 1. Check pending reservations limit
      const pendingCountRes = await manager.query(
        `SELECT COUNT(*) as count FROM "reservations"
         WHERE "library_id" = $1 AND "reader_user_id" = $2 AND "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')`,
        [libraryId, targetUserId],
      );
      const pendingCount = parseInt(pendingCountRes[0]?.count || '0', 10);
      if (pendingCount >= policy.maxPendingReservations) {
        throw new BadRequestException(
          `Reader pending reservation limit (${policy.maxPendingReservations}) reached`,
        );
      }

      // 2. Check for duplicate active hold on this edition
      const dupRes = await manager.query(
        `SELECT "reservation_id" FROM "reservations"
         WHERE "library_id" = $1 AND "reader_user_id" = $2 AND "edition_id" = $3
           AND "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')`,
        [libraryId, targetUserId, dto.editionId],
      );
      if (dupRes.length > 0) {
        throw new ConflictException('Reader already has an active hold on this edition');
      }

      // 3. Check if reader currently has this book on loan
      const activeLoanCheck = await manager.query(
        `SELECT l."loan_id" FROM "loans" l
         JOIN "book_copies" c ON c."copy_id" = l."copy_id"
         WHERE l."library_id" = $1 AND l."reader_user_id" = $2 AND c."edition_id" = $3
           AND l."status" IN ('ACTIVE', 'OVERDUE')`,
        [libraryId, targetUserId, dto.editionId],
      );
      if (activeLoanCheck.length > 0) {
        throw new BadRequestException('Reader currently has a physical copy of this edition checked out on loan');
      }

      // 4. Fetch Edition & Book title
      const editionRows = await manager.query(
        `SELECT e.*, b.title as "bookTitle",
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName"
         FROM "book_editions" e
         JOIN "books" b ON b.book_id = e.book_id
         WHERE e.edition_id = $1`,
        [dto.editionId],
      );
      if (editionRows.length === 0) {
        throw new NotFoundException(`Edition '${dto.editionId}' not found`);
      }
      const edition = editionRows[0];
      await requireAllowedBook(manager, audienceSql('b'), policy, edition.book_id);

      const [{ here, lent }] = await manager.query(
        `SELECT COUNT(*)::int AS "here", COUNT(*) FILTER (WHERE NOT "reference_only")::int AS "lent" FROM "book_copies"
         WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" NOT IN ('LOST', 'WITHDRAWN')`,
        [libraryId, dto.editionId],
      );
      if (here > 0 && lent === 0) {
        throw new BadRequestException(`"${edition.bookTitle}" can only be read in the library, so it can't be reserved.`);
      }

      // 5. Check if an available copy is sitting on shelf right now
      const availCopyRows = await manager.query(
        `SELECT * FROM "book_copies"
         WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" = 'AVAILABLE' AND NOT "reference_only"
         ORDER BY "created_at" ASC
         LIMIT 1
         FOR UPDATE`,
        [libraryId, dto.editionId],
      );

      let initialStatus = ReservationStatus.WAITLISTED;
      let assignedCopyId: string | null = null;
      let assignedBarcode: string | null = null;

      if (availCopyRows.length > 0) {
        const availCopy = availCopyRows[0];
        initialStatus = ReservationStatus.ALLOCATED;
        assignedCopyId = availCopy.copy_id;
        assignedBarcode = availCopy.barcode;

        // Mark copy as ON_HOLD
        await manager.query(
          `UPDATE "book_copies"
           SET "status" = 'ON_HOLD', "updated_at" = NOW()
           WHERE "copy_id" = $1`,
          [availCopy.copy_id],
        );
      }

      // 6. Create Reservation
      const res = extractRow(
        await manager.query(
          `INSERT INTO "reservations" (
            "library_id", "reader_user_id", "edition_id", "assigned_copy_id", "status",
            "created_at", "allocated_at"
          ) VALUES ($1, $2, $3, $4, $5, NOW(), $6)
          RETURNING *`,
          [
            libraryId,
            targetUserId,
            dto.editionId,
            assignedCopyId,
            initialStatus,
            assignedCopyId ? new Date().toISOString() : null,
          ],
        ),
      );

      // Compute queue position
      let queuePos = 1;
      if (initialStatus === ReservationStatus.WAITLISTED) {
        const queueRes = await manager.query(
          `SELECT COUNT(*) as count FROM "reservations"
           WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" = 'WAITLISTED'
             AND "created_at" <= (SELECT "created_at" FROM "reservations" WHERE "reservation_id" = $3)`,
          [libraryId, dto.editionId, res.reservation_id],
        );
        queuePos = Math.max(1, parseInt(queueRes[0]?.count || '1', 10));
      }
      const waits =
        initialStatus === ReservationStatus.WAITLISTED
          ? await this.waitEstimates(manager, libraryId, policy, [
              { reservationId: res.reservation_id, editionId: dto.editionId, position: queuePos },
            ])
          : null;

      return {
        reservationId: res.reservation_id,
        libraryId,
        readerUserId: targetUserId,
        editionId: dto.editionId,
        bookTitle: edition.bookTitle,
        authorName: edition.authorName,
        editionLabel: edition.edition_label,
        assignedCopyId,
        assignedBarcode,
        status: initialStatus,
        queuePosition: queuePos,
        estimatedWaitDays: waits?.get(res.reservation_id),
        createdAt: new Date(res.created_at).toISOString(),
        allocatedAt: res.allocated_at ? new Date(res.allocated_at).toISOString() : null,
        readyAt: null,
        pickupDeadlineAt: null,
        fulfilledAt: null,
        cancelledAt: null,
      };
    });
  }

  /**
   * Staff confirms that an allocated physical copy is physically placed and ready for reader pickup.
   * Specification rule: The 72-hour default pickup countdown starts ONLY after
   * the copy is physically ready and its pickup location is confirmed.
   */
  async markReadyForPickup(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    reservationId: string,
    dto: ReadyForPickupDto,
  ): Promise<ReservationDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const policy = await this.policyService.getCirculationPolicyWithManager(manager, libraryId);

      // 1. Lock Reservation FOR UPDATE
      const resRows = await manager.query(
        `SELECT
          r.*,
          e.edition_label as "editionLabel",
          b.title as "bookTitle",
          c.barcode as "assignedBarcode",
          c.home_location_id,
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName"
         FROM "reservations" r
         JOIN "book_editions" e ON e.edition_id = r.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         LEFT JOIN "book_copies" c ON c.copy_id = r.assigned_copy_id
         WHERE r.library_id = $1 AND r.reservation_id = $2
         FOR UPDATE OF r`,
        [libraryId, reservationId],
      );

      if (resRows.length === 0) {
        throw new NotFoundException(`Reservation '${reservationId}' not found`);
      }
      const reservation = resRows[0];

      if (reservation.status !== ReservationStatus.ALLOCATED) {
        throw new BadRequestException(
          `Reservation status must be ALLOCATED to confirm pickup readiness (current status: ${reservation.status})`,
        );
      }
      if (!reservation.assigned_copy_id) {
        throw new BadRequestException('No physical copy has been allocated to this reservation');
      }

      // 2. Lock Copy FOR UPDATE and update physical pickup location if provided
      await manager.query(
        `SELECT copy_id FROM "book_copies" WHERE copy_id = $1 FOR UPDATE`,
        [reservation.assigned_copy_id],
      );

      const pickupLocationId = dto.pickupLocationId || reservation.home_location_id;
      if (pickupLocationId) {
        await manager.query(
          `UPDATE "book_copies"
           SET "current_location_id" = $1, "updated_at" = NOW()
           WHERE "copy_id" = $2`,
          [pickupLocationId, reservation.assigned_copy_id],
        );
      }

      // 3. Set Ready and start pickup countdown (default 72 hours from confirmation, not counting closed days)
      const calendar = await loadLibraryCalendar(manager, libraryId);
      const pickupDeadline = calendar.addOpenHours(new Date(), policy.pickupWindowHours);

      const updated = extractRow(
        await manager.query(
          `UPDATE "reservations"
           SET "status" = 'READY_FOR_PICKUP',
               "ready_at" = NOW(),
               "pickup_deadline_at" = $1
           WHERE "reservation_id" = $2
           RETURNING *`,
          [pickupDeadline.toISOString(), reservationId],
        ),
      );

      this.logger.log(
        `Reservation ${reservationId} marked READY_FOR_PICKUP. Deadline: ${pickupDeadline.toISOString()}`,
      );

      if (this.notificationsService) {
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: updated.reader_user_id,
            libraryId,
            eventType: 'RESERVATION_READY_FOR_PICKUP',
            title: `Ready for Pickup: ${reservation.bookTitle}`,
            body: `Your reserved copy of "${reservation.bookTitle}" (${reservation.assignedBarcode || ''}) is ready for pickup. Please collect it by ${formatLibraryDate(pickupDeadline, calendar.timeZone)}.`,
            dedupeKey: `notif-res-ready-${reservationId}`,
            payload: {
              reservationId,
              pickupDeadline: pickupDeadline.toISOString(),
              pickupLocationId,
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
            action: 'MARK_READY_FOR_PICKUP',
            entityType: 'RESERVATION',
            entityId: reservationId,
            newValue: {
              pickupDeadline: pickupDeadline.toISOString(),
              pickupLocationId,
            },
          },
          manager,
        );
      }

      return {
        reservationId: updated.reservation_id,
        libraryId,
        readerUserId: updated.reader_user_id,
        editionId: updated.edition_id,
        bookTitle: reservation.bookTitle,
        authorName: reservation.authorName,
        editionLabel: reservation.editionLabel,
        assignedCopyId: reservation.assigned_copy_id,
        assignedBarcode: reservation.assignedBarcode,
        pickupLocationCode: dto.pickupLocationId,
        status: ReservationStatus.READY_FOR_PICKUP,
        createdAt: new Date(updated.created_at).toISOString(),
        allocatedAt: updated.allocated_at ? new Date(updated.allocated_at).toISOString() : null,
        readyAt: new Date(updated.ready_at).toISOString(),
        pickupDeadlineAt: new Date(updated.pickup_deadline_at).toISOString(),
        fulfilledAt: null,
        cancelledAt: null,
      };
    });
  }

  /**
   * Idempotent Expiry & Reassignment Engine:
   * Finds reservations whose 72-hour pickup deadline has expired.
   * Safely marks expired and reassigns copy to the next FIFO waitlisted reader.
   * If no waitlist exists, returns copy to AVAILABLE.
   */
  async processExpiries(
    organizationId: string,
    libraryId: string,
  ): Promise<{ expiredCount: number; reassignedCount: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // 1. Lock all expired reservations
      const expiredRows = await manager.query(
        `SELECT * FROM "reservations"
         WHERE "library_id" = $1 AND "status" = 'READY_FOR_PICKUP' AND "pickup_deadline_at" < NOW()
         FOR UPDATE`,
        [libraryId],
      );

      let reassignedCount = 0;

      for (const res of expiredRows) {
        // Mark expired
        await manager.query(
          `UPDATE "reservations"
           SET "status" = 'EXPIRED'
           WHERE "reservation_id" = $1`,
          [res.reservation_id],
        );

        if (this.notificationsService) {
          await this.notificationsService.createNotification(
            organizationId,
            {
              userId: res.reader_user_id,
              libraryId,
              eventType: 'RESERVATION_EXPIRED',
              title: `Hold Expired: Reservation #${res.reservation_id}`,
              body: `Your hold reservation has expired as it was not collected within the pickup window.`,
              dedupeKey: `notif-res-expired-${res.reservation_id}`,
              payload: { reservationId: res.reservation_id, expiredAt: new Date().toISOString() },
            },
            manager,
          );
        }

        if (this.auditService) {
          await this.auditService.log(
            organizationId,
            {
              libraryId,
              actorUserId: SYSTEM_ACTOR_ID,
              action: 'EXPIRE_RESERVATION',
              entityType: 'RESERVATION',
              entityId: res.reservation_id,
              newValue: { expiredAt: new Date().toISOString() },
            },
            manager,
          );
        }

        if (!res.assigned_copy_id) continue;

        // Lock copy FOR UPDATE
        const copyRows = await manager.query(
          `SELECT * FROM "book_copies" WHERE "copy_id" = $1 FOR UPDATE`,
          [res.assigned_copy_id],
        );
        if (copyRows.length === 0) continue;
        const copy = copyRows[0];

        // Check next waitlist reservation
        const waitlistRows = await manager.query(
          `SELECT * FROM "reservations"
           WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" = 'WAITLISTED'
           ORDER BY "created_at" ASC
           LIMIT 1
           FOR UPDATE`,
          [libraryId, res.edition_id],
        );

        if (waitlistRows.length > 0) {
          const nextWaitlist = waitlistRows[0];
          await manager.query(
            `UPDATE "reservations"
             SET "status" = 'ALLOCATED', "assigned_copy_id" = $1, "allocated_at" = NOW()
             WHERE "reservation_id" = $2`,
            [copy.copy_id, nextWaitlist.reservation_id],
          );
          // Copy remains ON_HOLD
          await manager.query(
            `UPDATE "book_copies"
             SET "status" = 'ON_HOLD', "current_location_id" = "home_location_id", "updated_at" = NOW()
             WHERE "copy_id" = $1`,
            [copy.copy_id],
          );
          reassignedCount++;
        } else {
          // Release copy back to AVAILABLE
          await manager.query(
            `UPDATE "book_copies"
             SET "status" = 'AVAILABLE', "current_location_id" = "home_location_id", "updated_at" = NOW()
             WHERE "copy_id" = $1`,
            [copy.copy_id],
          );
        }
      }

      this.logger.log(
        `Expiry sweep for library ${libraryId}: ${expiredRows.length} expired, ${reassignedCount} reassigned.`,
      );

      return {
        expiredCount: expiredRows.length,
        reassignedCount,
      };
    });
  }

  /**
   * Cancels an active reservation and safely releases any assigned copy.
   */
  async cancelReservation(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    reservationId: string,
    restrictToReaderUserId?: string,
  ): Promise<ReservationDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const resRows = await manager.query(
        `SELECT
          r.*,
          e.edition_label as "editionLabel",
          b.title as "bookTitle",
          c.barcode as "assignedBarcode",
          (
            SELECT a.name FROM "authors" a
            JOIN "book_authors" ba ON ba.author_id = a.author_id
            WHERE ba.book_id = b.book_id
            LIMIT 1
          ) as "authorName"
         FROM "reservations" r
         JOIN "book_editions" e ON e.edition_id = r.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         LEFT JOIN "book_copies" c ON c.copy_id = r.assigned_copy_id
         WHERE r.library_id = $1 AND r.reservation_id = $2
         FOR UPDATE OF r`,
        [libraryId, reservationId],
      );

      if (resRows.length === 0) {
        throw new NotFoundException(`Reservation '${reservationId}' not found`);
      }
      const reservation = resRows[0];

      if (restrictToReaderUserId && reservation.reader_user_id !== restrictToReaderUserId) {
        throw new ForbiddenException('Access denied: You can only cancel your own reservations');
      }

      if ([ReservationStatus.FULFILLED, ReservationStatus.EXPIRED, ReservationStatus.CANCELLED].includes(reservation.status)) {
        throw new BadRequestException(`Cannot cancel reservation in ${reservation.status} state`);
      }

      // Mark cancelled
      const updated = extractRow(
        await manager.query(
          `UPDATE "reservations"
           SET "status" = 'CANCELLED', "cancelled_at" = NOW()
           WHERE "reservation_id" = $1
           RETURNING *`,
          [reservationId],
        ),
      );
      // Another branch may have been asked for a copy for this hold, and not have sent it yet.
      await manager.query(
        `UPDATE "copy_transfers" SET "status" = 'CANCELLED', "cancel_reason" = 'The hold was cancelled', "updated_at" = NOW()
         WHERE "reservation_id" = $1 AND "status" = 'REQUESTED'`,
        [reservationId],
      );

      // If a copy was assigned, reassign or release
      if (reservation.assigned_copy_id) {
        const copyRows = await manager.query(
          `SELECT * FROM "book_copies" WHERE "copy_id" = $1 FOR UPDATE`,
          [reservation.assigned_copy_id],
        );
        if (copyRows.length > 0) {
          const copy = copyRows[0];
          // Check next in queue
          const waitlistRows = await manager.query(
            `SELECT * FROM "reservations"
             WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" = 'WAITLISTED'
             ORDER BY "created_at" ASC
             LIMIT 1
             FOR UPDATE`,
            [libraryId, reservation.edition_id],
          );

          if (waitlistRows.length > 0) {
            await manager.query(
              `UPDATE "reservations"
               SET "status" = 'ALLOCATED', "assigned_copy_id" = $1, "allocated_at" = NOW()
               WHERE "reservation_id" = $2`,
              [copy.copy_id, waitlistRows[0].reservation_id],
            );
          } else {
            await manager.query(
              `UPDATE "book_copies"
               SET "status" = 'AVAILABLE', "current_location_id" = "home_location_id", "updated_at" = NOW()
               WHERE "copy_id" = $1`,
              [copy.copy_id],
            );
          }
        }
      }

      return {
        reservationId: updated.reservation_id,
        libraryId,
        readerUserId: updated.reader_user_id,
        editionId: updated.edition_id,
        bookTitle: reservation.bookTitle,
        authorName: reservation.authorName,
        editionLabel: reservation.editionLabel,
        assignedCopyId: null,
        assignedBarcode: null,
        status: ReservationStatus.CANCELLED,
        createdAt: new Date(updated.created_at).toISOString(),
        allocatedAt: updated.allocated_at ? new Date(updated.allocated_at).toISOString() : null,
        readyAt: updated.ready_at ? new Date(updated.ready_at).toISOString() : null,
        pickupDeadlineAt: updated.pickup_deadline_at ? new Date(updated.pickup_deadline_at).toISOString() : null,
        fulfilledAt: null,
        cancelledAt: new Date(updated.cancelled_at).toISOString(),
      };
    });
  }

  /**
   * Queries reservations for the circulation desk or reader dashboard.
   */
  async getReservations(
    organizationId: string,
    libraryId: string,
    query: ReservationsQueryDto,
  ): Promise<{ items: ReservationDto[]; total: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    const { readerUserId, editionId, status, limit = 50, offset = 0 } = query;
    const where = [`r.library_id = $1`];
    const params: any[] = [libraryId];
    let pIdx = 2;

    if (readerUserId) {
      params.push(readerUserId);
      where.push(`r.reader_user_id = $${pIdx}`);
      pIdx++;
    }

    if (editionId) {
      params.push(editionId);
      where.push(`r.edition_id = $${pIdx}`);
      pIdx++;
    }

    if (status) {
      params.push(status);
      where.push(`r.status = $${pIdx}`);
      pIdx++;
    }

    const baseSql = `
      FROM "reservations" r
      JOIN "book_editions" e ON e.edition_id = r.edition_id
      JOIN "books" b ON b.book_id = e.book_id
      LEFT JOIN "book_copies" c ON c.copy_id = r.assigned_copy_id
      LEFT JOIN "locations" pl ON pl.location_id = c.current_location_id AND r.status = 'READY_FOR_PICKUP'
      LEFT JOIN "reader_profiles" rp ON rp.user_id = r.reader_user_id
      WHERE ${where.join(' AND ')}
    `;

    const countRes = await tenantDs.query(`SELECT COUNT(*) as total ${baseSql}`, params);
    const total = parseInt(countRes[0]?.total || '0', 10);

    const selectSql = `
      SELECT
        r.*,
        e.edition_label as "editionLabel",
        b.title as "bookTitle",
        c.barcode as "assignedBarcode",
        pl.code as "pickupLocationCode",
        pl.name as "pickupLocationName",
        rp.display_name as "readerName",
        CASE WHEN r.status = 'WAITLISTED' THEN (
          SELECT COUNT(*)::int FROM "reservations" q
          WHERE q.library_id = r.library_id AND q.edition_id = r.edition_id AND q.status = 'WAITLISTED'
            AND q.created_at <= r.created_at
        ) END as "queuePosition",
        (
          SELECT a.name FROM "authors" a
          JOIN "book_authors" ba ON ba.author_id = a.author_id
          WHERE ba.book_id = b.book_id
          LIMIT 1
        ) as "authorName"
      ${baseSql}
      ORDER BY (r.status IN ('READY_FOR_PICKUP', 'ALLOCATED', 'WAITLISTED')) DESC, r.created_at ASC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;

    params.push(limit, offset);
    const rows = await tenantDs.query(selectSql, params);

    const waitlisted = rows
      .filter((r: any) => r.queuePosition)
      .map((r: any) => ({ reservationId: r.reservation_id, editionId: r.edition_id, position: r.queuePosition }));
    const waits = waitlisted.length
      ? await this.waitEstimates(
          tenantDs.manager,
          libraryId,
          await this.policyService.getCirculationPolicyWithManager(tenantDs.manager, libraryId),
          waitlisted,
        )
      : null;

    const items: ReservationDto[] = rows.map((r: any) => ({
      reservationId: r.reservation_id,
      libraryId: r.library_id,
      readerUserId: r.reader_user_id,
      readerName: r.readerName || undefined,
      editionId: r.edition_id,
      bookTitle: r.bookTitle,
      authorName: r.authorName,
      editionLabel: r.editionLabel,
      assignedCopyId: r.assigned_copy_id,
      assignedBarcode: r.assignedBarcode,
      pickupLocationCode: r.pickupLocationCode,
      pickupLocationName: r.pickupLocationName,
      status: r.status as ReservationStatus,
      queuePosition: r.queuePosition ?? undefined,
      estimatedWaitDays: waits?.get(r.reservation_id),
      createdAt: new Date(r.created_at).toISOString(),
      allocatedAt: r.allocated_at ? new Date(r.allocated_at).toISOString() : null,
      readyAt: r.ready_at ? new Date(r.ready_at).toISOString() : null,
      pickupDeadlineAt: r.pickup_deadline_at ? new Date(r.pickup_deadline_at).toISOString() : null,
      fulfilledAt: r.fulfilled_at ? new Date(r.fulfilled_at).toISOString() : null,
      cancelledAt: r.cancelled_at ? new Date(r.cancelled_at).toISOString() : null,
    }));

    return { items, total };
  }

  /**
   * How long each waitlisted hold has left to wait, from how long this library's
   * readers usually keep the book (or the loan period, for a book with little history).
   */
  private async waitEstimates(
    manager: EntityManager,
    libraryId: string,
    policy: CirculationPolicyDto,
    holds: { reservationId: string; editionId: string; position: number }[],
  ): Promise<Map<string, number | null>> {
    const editionIds = [...new Set(holds.map((h) => h.editionId))];
    const copies: { edition_id: string; days_out: number | null }[] = await manager.query(
      `SELECT c.edition_id, EXTRACT(EPOCH FROM NOW() - l.checked_out_at)::float / 86400 AS days_out
       FROM "book_copies" c
       LEFT JOIN "loans" l ON l.copy_id = c.copy_id AND l.status IN ('ACTIVE', 'OVERDUE')
       WHERE c.library_id = $1 AND c.edition_id = ANY($2) AND c.status NOT IN ('LOST', 'DAMAGED', 'WITHDRAWN', 'IN_TRANSIT') AND NOT c.reference_only`,
      [libraryId, editionIds],
    );
    const medians: { edition_id: string; days: number }[] = await manager.query(
      `SELECT wanted.edition_id,
         PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM l.returned_at - l.checked_out_at) / 86400)::float AS days
       FROM "book_editions" wanted
       JOIN "book_editions" e ON e.book_id = wanted.book_id
       JOIN "book_copies" c ON c.edition_id = e.edition_id AND c.library_id = $1
       JOIN "loans" l ON l.copy_id = c.copy_id AND l.status = 'RETURNED' AND l.returned_at > l.checked_out_at
       WHERE wanted.edition_id = ANY($2)
       GROUP BY wanted.edition_id
       HAVING COUNT(*) >= $3`,
      [libraryId, editionIds, MIN_LOANS_FOR_MEDIAN],
    );
    const usualDays = new Map(medians.map((m) => [m.edition_id, m.days]));
    return new Map(
      holds.map((h) => [
        h.reservationId,
        estimateWaitDays(
          h.position,
          copies.filter((c) => c.edition_id === h.editionId).map((c) => c.days_out),
          usualDays.get(h.editionId) ?? policy.loanPeriodDays,
        ),
      ]),
    );
  }
}
