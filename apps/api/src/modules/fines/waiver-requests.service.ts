import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { WaiverRequestDto, WaiverRequestStatus } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { CreateWaiverRequestDto, DecideWaiverDto } from './dto/fine-rules.dto';
import { logReductions } from './fine-events';
import { lockOwedFines, reduceFines } from './reduce-fines';

/** Readers asking for a fine to be waived, and staff answering. */
@Injectable()
export class WaiverRequestsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** Pending ones first, oldest at the top. */
  async list(organizationId: string, libraryId: string, readerUserId?: string): Promise<WaiverRequestDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.read(tenantDs.manager, libraryId, `AND ($2::uuid IS NULL OR r."reader_user_id" = $2)`, readerUserId ?? null);
  }

  async create(organizationId: string, libraryId: string, readerUserId: string, dto: CreateWaiverRequestDto) {
    const fineIds = [...new Set(dto.fineIds)];
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const fines = await lockOwedFines(manager, { libraryId, readerUserId, fineIds });
      if (fines.length !== fineIds.length) {
        throw new BadRequestException('Some of these fines are already settled. Refresh and try again.');
      }
      const [asked] = await manager.query(
        `SELECT 1 FROM "fine_waiver_requests" WHERE "reader_user_id" = $1 AND "status" = 'PENDING' AND "fine_ids" && $2::uuid[]`,
        [readerUserId, fineIds],
      );
      if (asked) throw new ConflictException('You have already asked about this fine. The library will get back to you.');
      const [{ request_id: id }] = await manager.query(
        `INSERT INTO "fine_waiver_requests" ("library_id", "reader_user_id", "fine_ids", "message")
         VALUES ($1, $2, $3, $4) RETURNING "request_id"`,
        [libraryId, readerUserId, fineIds, dto.message],
      );
      return (await this.read(manager, libraryId, `AND r."request_id" = $2`, id))[0];
    });
  }

  async decide(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    requestId: string,
    dto: DecideWaiverDto,
    ownAllowed = true,
  ): Promise<WaiverRequestDto> {
    if (dto.decision === 'REJECT' && !dto.note) throw new BadRequestException('Tell the reader why.');
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const [request] = await manager.query(
        `SELECT * FROM "fine_waiver_requests" WHERE "library_id" = $1 AND "request_id" = $2 FOR UPDATE`,
        [libraryId, requestId],
      );
      if (!request) throw new NotFoundException('That request no longer exists.');
      if (!ownAllowed && request.reader_user_id === actorUserId) {
        throw new ForbiddenException("You can't decide on your own request. Ask someone else at the library.");
      }
      if (request.status !== 'PENDING') throw new ConflictException('Someone has already answered this request.');

      const who = { libraryId, readerUserId: request.reader_user_id, fineIds: request.fine_ids };
      const owed =
        (await lockOwedFines(manager, who)).reduce((sum, f) => sum + Math.round(parseFloat(f.outstanding_amount) * 100), 0) / 100;
      let status: WaiverRequestStatus = 'REJECTED';
      let waived = 0;
      if (dto.decision !== 'REJECT') {
        if (owed === 0) throw new ConflictException('These fines have been settled since, so there is nothing left to waive.');
        if (dto.decision === 'PARTLY_APPROVE' && (!dto.amount || dto.amount >= owed)) {
          throw new BadRequestException(`Enter an amount below the ${owed.toFixed(2)} still owed.`);
        }
        status = dto.decision === 'APPROVE' ? 'APPROVED' : 'PARTLY_APPROVED';
        const { total, reductions } = await reduceFines(manager, who, dto.decision === 'APPROVE' ? owed : dto.amount!);
        waived = total;
        await logReductions(this.auditService, manager, {
          organizationId, libraryId, actorUserId, reductions, reason: dto.note || `Reader's request: ${request.message}`,
        });
      }
      await manager.query(
        `UPDATE "fine_waiver_requests"
         SET "status" = $2, "amount_waived" = $3, "decision_note" = $4, "decided_by_user_id" = $5, "decided_at" = NOW()
         WHERE "request_id" = $1`,
        [requestId, status, waived, dto.note || null, actorUserId],
      );
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'DECIDE_FINE_WAIVER',
          entityType: 'FINE_WAIVER_REQUEST',
          entityId: requestId,
          oldValue: { status: 'PENDING' },
          newValue: { status, amountWaived: waived, note: dto.note || null },
        },
        manager,
      );
      const note = dto.note ? ` The library says: "${dto.note}"` : '';
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId: request.reader_user_id,
          libraryId,
          eventType: 'FINE_WAIVER_DECIDED',
          title: { APPROVED: 'Fine waived', PARTLY_APPROVED: 'Fine partly waived', REJECTED: 'Fine not waived' }[status as string]!,
          body:
            status === 'REJECTED'
              ? `Your request to waive a fine was turned down.${note}`
              : `${waived.toFixed(2)} was waived; you now owe ${(owed - waived).toFixed(2)} on the fines you asked about.${note}`,
          dedupeKey: `notif-waiver-${requestId}`,
          payload: { requestId, status, amountWaived: waived },
        },
        manager,
      );
      return (await this.read(manager, libraryId, `AND r."request_id" = $2`, requestId))[0];
    });
  }

  private read(manager: EntityManager, libraryId: string, where: string, param: string | null): Promise<WaiverRequestDto[]> {
    return manager.query(
      `SELECT r."request_id" AS "requestId", r."reader_user_id" AS "readerUserId", p."display_name" AS "readerName",
              r."message", r."status", r."fine_ids" AS "fineIds", f."titles" AS "bookTitles", f."owed" AS "outstanding",
              r."amount_waived"::float AS "amountWaived", r."decision_note" AS "decisionNote",
              r."created_at" AS "createdAt", r."decided_at" AS "decidedAt"
       FROM "fine_waiver_requests" r
       LEFT JOIN "reader_profiles" p ON p."user_id" = r."reader_user_id"
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(x."outstanding_amount"), 0)::float AS "owed",
                COALESCE(ARRAY_AGG(DISTINCT b."title") FILTER (WHERE b."title" IS NOT NULL), '{}') AS "titles"
         FROM "fines" x
         LEFT JOIN "loans" l ON l."loan_id" = x."loan_id"
         LEFT JOIN "book_copies" c ON c."copy_id" = l."copy_id"
         LEFT JOIN "book_editions" e ON e."edition_id" = c."edition_id"
         LEFT JOIN "books" b ON b."book_id" = e."book_id"
         WHERE x."fine_id" = ANY(r."fine_ids")
       ) f
       WHERE r."library_id" = $1 ${where}
       ORDER BY (r."status" = 'PENDING') DESC, CASE WHEN r."status" = 'PENDING' THEN r."created_at" END ASC,
                r."decided_at" DESC
       LIMIT 100`,
      [libraryId, param],
    );
  }
}
