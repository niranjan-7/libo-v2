import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ConditionAlertDto,
  CopyCondition,
  CopyHistoryEntryDto,
  CopyStatus,
  ReplacementDto,
  ReplacementListResponse,
  ReplacementStatus,
} from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { releaseCopy } from '../circulation/release-copy';
import { addCopyHistory, CONDITION_ORDER, recordCondition } from './copy-history';
import { hasOpenReplacement, raiseReplacement } from './raise-replacement';
import { CreateReplacementDto, ReplacementsQueryDto, ResolveAlertDto } from './dto';

const OPEN = `('REQUESTED', 'APPROVED', 'ORDERED')`;
const MAX_LISTED = 200;

/** Replacing copies that are damaged, lost or worn, and flagging the ones that keep getting worse. */
@Injectable()
export class ReplacementsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async list(organizationId: string, libraryId: string, query: ReplacementsQueryDto): Promise<ReplacementListResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [totals] = await tenantDs.query(
      `SELECT COUNT(*)::int AS "openCount", COALESCE(SUM("estimated_cost"), 0)::float AS "openCost"
       FROM "copy_replacements" WHERE "library_id" = $1 AND "status" IN ${OPEN}`,
      [libraryId],
    );
    const where = query.show === 'closed' ? `AND r."status" NOT IN ${OPEN}` : `AND r."status" IN ${OPEN}`;
    return { items: await this.read(tenantDs.manager, libraryId, where), ...totals };
  }

  async create(organizationId: string, libraryId: string, actorUserId: string, dto: CreateReplacementDto) {
    return this.transaction(organizationId, async (manager) => {
      const copy = await this.lockCopy(manager, libraryId, dto.copyId);
      const id = await raiseReplacement(manager, copy, { ...dto, libraryId, actorUserId, source: 'MANUAL' });
      await this.audit(organizationId, manager, libraryId, actorUserId, 'REQUEST_REPLACEMENT', id, null, {
        barcode: copy.barcode,
        reason: dto.reason,
      });
      return this.one(manager, libraryId, id);
    });
  }

  /** REQUESTED to APPROVED, or APPROVED to ORDERED. */
  async advance(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    replacementId: string,
    to: 'APPROVED' | 'ORDERED',
  ): Promise<ReplacementDto> {
    return this.transaction(organizationId, async (manager) => {
      const { request } = await this.lockRequest(manager, libraryId, replacementId);
      const from: ReplacementStatus = to === 'APPROVED' ? 'REQUESTED' : 'APPROVED';
      if (request.status !== from) throw this.wrongStep(request.status);
      await manager.query(
        `UPDATE "copy_replacements" SET "status" = $2, "updated_at" = NOW() WHERE "replacement_id" = $1`,
        [replacementId, to],
      );
      await this.audit(
        organizationId, manager, libraryId, actorUserId, `REPLACEMENT_${to}`, replacementId, { status: from }, { status: to },
      );
      return this.one(manager, libraryId, replacementId);
    });
  }

  /** The new copy takes over the old one's shelf and hold; the old one is withdrawn. */
  async receive(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    replacementId: string,
    barcode: string,
  ): Promise<ReplacementDto> {
    return this.transaction(organizationId, async (manager) => {
      const { request, copy } = await this.lockRequest(manager, libraryId, replacementId);
      if (request.status !== 'APPROVED' && request.status !== 'ORDERED') throw this.wrongStep(request.status);
      if (copy.status === CopyStatus.LOANED) {
        throw new ConflictException(`${copy.barcode} is still on loan. Return it or mark the loan as lost first.`);
      }
      const [taken] = await manager.query(
        `SELECT 1 FROM "book_copies" WHERE "library_id" = $1 AND UPPER("barcode") = UPPER($2)`,
        [libraryId, barcode],
      );
      if (taken) throw new ConflictException(`The barcode ${barcode} is already in use.`);

      await manager.query(
        `UPDATE "book_copies" SET "status" = 'WITHDRAWN', "current_location_id" = NULL, "updated_at" = NOW()
         WHERE "copy_id" = $1`,
        [copy.copy_id],
      );
      const [created] = await manager.query(
        `INSERT INTO "book_copies"
           ("library_id", "edition_id", "barcode", "status", "condition", "home_location_id", "current_location_id")
         VALUES ($1, $2, $3, $4, 'NEW', $5, $6)
         RETURNING "copy_id"`,
        [
          libraryId,
          copy.edition_id,
          barcode,
          copy.status === CopyStatus.ON_HOLD ? CopyStatus.ON_HOLD : CopyStatus.AVAILABLE,
          copy.home_location_id,
          copy.current_location_id ?? copy.home_location_id,
        ],
      );
      if (copy.status === CopyStatus.ON_HOLD) {
        await manager.query(
          `UPDATE "reservations" SET "assigned_copy_id" = $2
           WHERE "assigned_copy_id" = $1 AND "status" IN ('ALLOCATED', 'READY_FOR_PICKUP')`,
          [copy.copy_id, created.copy_id],
        );
      } else {
        await releaseCopy(manager, { copyId: created.copy_id, editionId: copy.edition_id, libraryId });
      }
      await manager.query(
        `UPDATE "copy_replacements" SET "status" = 'RECEIVED', "new_copy_id" = $2, "updated_at" = NOW()
         WHERE "replacement_id" = $1`,
        [replacementId, created.copy_id],
      );
      const history = { libraryId, actorUserId };
      await addCopyHistory(manager, { ...history, copyId: copy.copy_id, kind: 'REPLACED', note: `Replaced by ${barcode}` });
      await addCopyHistory(manager, {
        ...history, copyId: created.copy_id, kind: 'REPLACES', note: `Replaces ${copy.barcode}`,
      });
      await this.audit(
        organizationId, manager, libraryId, actorUserId, 'REPLACEMENT_RECEIVED', replacementId,
        { status: request.status, barcode: copy.barcode, copyStatus: copy.status },
        { status: 'RECEIVED', newBarcode: barcode },
      );
      return this.one(manager, libraryId, replacementId);
    });
  }

  /** Closes the request. The copy itself was never changed by it, so it carries on as it is. */
  async cancel(organizationId: string, libraryId: string, actorUserId: string, replacementId: string, reason: string) {
    return this.transaction(organizationId, async (manager) => {
      const { request, copy } = await this.lockRequest(manager, libraryId, replacementId);
      if (['RECEIVED', 'CANCELLED'].includes(request.status)) throw this.wrongStep(request.status);
      await manager.query(
        `UPDATE "copy_replacements" SET "status" = 'CANCELLED', "cancel_reason" = $2, "updated_at" = NOW()
         WHERE "replacement_id" = $1`,
        [replacementId, reason],
      );
      await addCopyHistory(manager, {
        libraryId, actorUserId, copyId: copy.copy_id, kind: 'REPLACEMENT_CANCELLED', note: reason,
      });
      await this.audit(
        organizationId, manager, libraryId, actorUserId, 'REPLACEMENT_CANCELLED', replacementId,
        { status: request.status }, { status: 'CANCELLED', reason },
      );
      return this.one(manager, libraryId, replacementId);
    });
  }

  async history(organizationId: string, libraryId: string, copyId: string): Promise<CopyHistoryEntryDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.query(
      `SELECT h."entry_id" AS "entryId", h."kind", h."old_condition" AS "oldCondition",
              h."new_condition" AS "newCondition", h."note", p."display_name" AS "actorName", h."created_at" AS "createdAt",
              EXISTS (SELECT 1 FROM "copy_photos" i WHERE i."entry_id" = h."entry_id") AS "hasPhoto"
       FROM "copy_history" h
       LEFT JOIN "reader_profiles" p ON p."user_id" = h."actor_user_id"
       WHERE h."library_id" = $1 AND h."copy_id" = $2
       ORDER BY h."created_at" DESC LIMIT 100`,
      [libraryId, copyId],
    );
  }

  /** Copies that got worse at least twice since staff last repaired, dismissed or asked to replace them.
   *  A new copy becoming merely good is ordinary use, so it doesn't count. */
  async alerts(organizationId: string, libraryId: string): Promise<ConditionAlertDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.query(
      `WITH handled AS (
         SELECT "copy_id", MAX("created_at") AS "at" FROM "copy_history"
         WHERE "library_id" = $1 AND "kind" IN ('REPAIRED', 'DISMISSED', 'REPLACEMENT_REQUESTED')
         GROUP BY "copy_id"
       )
       SELECT c."copy_id" AS "copyId", c."barcode", b."book_id" AS "bookId", b."title" AS "bookTitle",
              c."status", c."condition", COUNT(*)::int AS "timesWorse",
              (COUNT(*) FILTER (WHERE h."new_condition" = 'DAMAGED'))::int AS "timesDamaged",
              MAX(h."created_at") AS "lastWorseAt"
       FROM "copy_history" h
       JOIN "book_copies" c ON c."copy_id" = h."copy_id"
       JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN handled ON handled."copy_id" = h."copy_id"
       WHERE h."library_id" = $1 AND h."kind" = 'CONDITION'
         AND array_position(${CONDITION_ORDER}, h."new_condition"::text)
             > array_position(${CONDITION_ORDER}, h."old_condition"::text)
         AND h."new_condition" <> 'GOOD'
         AND (handled."at" IS NULL OR h."created_at" > handled."at")
         AND c."status" NOT IN ('LOST', 'WITHDRAWN')
         AND NOT EXISTS (
           SELECT 1 FROM "copy_replacements" r WHERE r."copy_id" = c."copy_id" AND r."status" IN ${OPEN}
         )
       GROUP BY c."copy_id", b."book_id"
       HAVING COUNT(*) >= 2
       ORDER BY MAX(h."created_at") DESC
       LIMIT ${MAX_LISTED}`,
      [libraryId],
    );
  }

  async resolveAlert(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    copyId: string,
    dto: ResolveAlertDto,
  ): Promise<{ resolved: boolean }> {
    if (dto.decision === 'DISMISSED' && !dto.note?.trim()) {
      throw new BadRequestException('Say why this alert can be dismissed.');
    }
    return this.transaction(organizationId, async (manager) => {
      const copy = await this.lockCopy(manager, libraryId, copyId);
      if (dto.decision === 'REPLACE') {
        await raiseReplacement(manager, copy, {
          libraryId,
          actorUserId,
          reason: copy.condition === CopyCondition.DAMAGED ? 'DAMAGED' : 'WORN',
          source: 'CONDITION_ALERT',
          notes: dto.note,
        });
      } else {
        if (dto.decision === 'REPAIRED') {
          const condition = dto.condition ?? CopyCondition.GOOD;
          await manager.query(`UPDATE "book_copies" SET "condition" = $2, "updated_at" = NOW() WHERE "copy_id" = $1`, [
            copyId,
            condition,
          ]);
          await recordCondition(manager, { libraryId, copyId, actorUserId, from: copy.condition, to: condition });
        }
        await addCopyHistory(manager, { libraryId, copyId, actorUserId, kind: dto.decision, note: dto.note });
      }
      await this.audit(
        organizationId, manager, libraryId, actorUserId, 'RESOLVE_CONDITION_ALERT', copyId,
        { condition: copy.condition }, { barcode: copy.barcode, ...dto }, 'BOOK_COPY',
      );
      return { resolved: true };
    });
  }

  /** The reader can't bring it back: closes the loan as lost, which also stops its late fines. */
  async markLoanLost(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    loanId: string,
    requestReplacement: boolean,
  ): Promise<{ lost: boolean }> {
    return this.transaction(organizationId, async (manager) => {
      const [found] = await manager.query(`SELECT "copy_id" FROM "loans" WHERE "library_id" = $1 AND "loan_id" = $2`, [
        libraryId,
        loanId,
      ]);
      if (!found) throw new NotFoundException('This loan no longer exists.');
      const copy = await this.lockCopy(manager, libraryId, found.copy_id);
      const [loan] = await manager.query(`SELECT * FROM "loans" WHERE "loan_id" = $1 FOR UPDATE`, [loanId]);
      if (!['ACTIVE', 'OVERDUE'].includes(loan.status)) throw new ConflictException('This book is no longer on loan.');

      await manager.query(`UPDATE "loans" SET "status" = 'LOST' WHERE "loan_id" = $1`, [loanId]);
      await manager.query(`UPDATE "book_copies" SET "status" = 'LOST', "updated_at" = NOW() WHERE "copy_id" = $1`, [
        copy.copy_id,
      ]);
      if (requestReplacement && !(await hasOpenReplacement(manager, copy.copy_id))) {
        await raiseReplacement(manager, copy, { libraryId, actorUserId, reason: 'LOST', source: 'LOST_LOAN' });
      }
      const [book] = await manager.query(
        `SELECT b."title" FROM "book_editions" e JOIN "books" b ON b."book_id" = e."book_id" WHERE e."edition_id" = $1`,
        [copy.edition_id],
      );
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId: loan.reader_user_id,
          libraryId,
          eventType: 'LOAN_LOST',
          title: `Marked as lost: ${book.title}`,
          body: `The library has marked "${book.title}" (${copy.barcode}) as lost. If you find it, please bring it back.`,
          dedupeKey: `notif-loan-lost-${loanId}`,
          payload: { loanId, barcode: copy.barcode },
        },
        manager,
      );
      await this.audit(
        organizationId, manager, libraryId, actorUserId, 'MARK_LOAN_LOST', loanId,
        { status: loan.status }, { status: 'LOST', barcode: copy.barcode }, 'LOAN',
      );
      return { lost: true };
    });
  }

  private async transaction<T>(organizationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(work);
  }

  private async lockCopy(manager: EntityManager, libraryId: string, copyId: string): Promise<any> {
    const [copy] = await manager.query(
      `SELECT * FROM "book_copies" WHERE "library_id" = $1 AND "copy_id" = $2 FOR UPDATE`,
      [libraryId, copyId],
    );
    if (!copy) throw new NotFoundException('That copy is not in this library.');
    return copy;
  }

  /** The copy first, like every other desk action. */
  private async lockRequest(manager: EntityManager, libraryId: string, replacementId: string) {
    const [found] = await manager.query(
      `SELECT "copy_id" FROM "copy_replacements" WHERE "library_id" = $1 AND "replacement_id" = $2`,
      [libraryId, replacementId],
    );
    if (!found) throw new NotFoundException('That replacement request no longer exists.');
    const copy = await this.lockCopy(manager, libraryId, found.copy_id);
    const [request] = await manager.query(`SELECT * FROM "copy_replacements" WHERE "replacement_id" = $1 FOR UPDATE`, [
      replacementId,
    ]);
    return { request, copy };
  }

  private wrongStep(status: string) {
    return new ConflictException(`This request is already ${status.toLowerCase()}. Refresh to see where it is.`);
  }

  private async one(manager: EntityManager, libraryId: string, id: string): Promise<ReplacementDto> {
    return (await this.read(manager, libraryId, `AND r."replacement_id" = $2`, [id]))[0];
  }

  private read(manager: EntityManager, libraryId: string, where: string, params: unknown[] = []): Promise<ReplacementDto[]> {
    return manager.query(
      `SELECT r."replacement_id" AS "replacementId", c."copy_id" AS "copyId", c."barcode", b."book_id" AS "bookId",
              b."title" AS "bookTitle", c."status" AS "copyStatus", r."reason", r."source", r."notes",
              r."estimated_cost"::float AS "estimatedCost", r."status", p."display_name" AS "requestedByName",
              n."barcode" AS "newBarcode", r."cancel_reason" AS "cancelReason",
              r."created_at" AS "createdAt", r."updated_at" AS "updatedAt"
       FROM "copy_replacements" r
       JOIN "book_copies" c ON c."copy_id" = r."copy_id"
       JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "book_copies" n ON n."copy_id" = r."new_copy_id"
       LEFT JOIN "reader_profiles" p ON p."user_id" = r."requested_by_user_id"
       WHERE r."library_id" = $1 ${where}
       ORDER BY r."updated_at" DESC LIMIT ${MAX_LISTED}`,
      [libraryId, ...params],
    );
  }

  private audit(
    organizationId: string,
    manager: EntityManager,
    libraryId: string,
    actorUserId: string,
    action: string,
    entityId: string,
    oldValue: Record<string, unknown> | null,
    newValue: Record<string, unknown>,
    entityType = 'REPLACEMENT',
  ) {
    return this.auditService.log(
      organizationId,
      { libraryId, actorUserId, action, entityType, entityId, oldValue, newValue },
      manager,
    );
  }
}
