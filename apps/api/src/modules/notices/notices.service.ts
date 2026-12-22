import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { NoticeDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { SaveNoticeDto } from './notices.dto';

const COLUMNS = `"notice_id" AS "noticeId", "kind", "title", "body", "starts_on"::text AS "startsOn", "ends_on"::text AS "endsOn",
  "library_id" IS NULL AS "wholeOrganization", "notify", "notified_at" AS "notifiedAt", "updated_at" AS "updatedAt"`;
const HERE = `("library_id" = $1 OR "library_id" IS NULL)`;
/** Staff see older notices for this long, to copy from or look back at. */
const KEEP_LISTED_DAYS = 90;

export interface NoticeEditor {
  userId: string;
  isAdmin: boolean;
}

@Injectable()
export class NoticesService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  /** What everyone in the library should see today, closures first. */
  async current(organizationId: string, libraryId: string): Promise<NoticeDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${COLUMNS} FROM "notices" WHERE ${HERE} AND $2::date BETWEEN "starts_on" AND "ends_on"
       ORDER BY ("kind" = 'CLOSURE') DESC, "starts_on" DESC, "created_at" DESC LIMIT 5`,
      [libraryId, await this.today(db.manager, libraryId)],
    );
  }

  async all(organizationId: string, libraryId: string): Promise<NoticeDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${COLUMNS} FROM "notices" WHERE ${HERE} AND "ends_on" >= CURRENT_DATE - ${KEEP_LISTED_DAYS}
       ORDER BY "starts_on" DESC, "created_at" DESC LIMIT 200`,
      [libraryId],
    );
  }

  async create(organizationId: string, libraryId: string, editor: NoticeEditor, dto: SaveNoticeDto): Promise<NoticeDto> {
    this.check(editor, dto);
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const noticeId = await db.transaction(async (manager) => {
      const [{ id }] = await manager.query(
        `INSERT INTO "notices" ("library_id", "kind", "title", "body", "starts_on", "ends_on", "notify", "created_by_user_id")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING "notice_id" AS "id"`,
        [...this.values(libraryId, dto), editor.userId],
      );
      await this.log(manager, organizationId, libraryId, editor, 'NOTICE_POSTED', id, dto);
      return id as string;
    });
    await this.sendDue(organizationId, libraryId);
    return this.one(db.manager, libraryId, noticeId);
  }

  async update(organizationId: string, libraryId: string, editor: NoticeEditor, id: string, dto: SaveNoticeDto): Promise<NoticeDto> {
    this.check(editor, dto);
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.mayChange(manager, libraryId, editor, id);
      await manager.query(
        `UPDATE "notices" SET "library_id" = $1, "kind" = $2, "title" = $3, "body" = $4, "starts_on" = $5, "ends_on" = $6,
           "notify" = $7, "updated_at" = NOW() WHERE "notice_id" = $8`,
        [...this.values(libraryId, dto), id],
      );
      await this.log(manager, organizationId, libraryId, editor, 'NOTICE_CHANGED', id, dto);
    });
    await this.sendDue(organizationId, libraryId);
    return this.one(db.manager, libraryId, id);
  }

  async remove(organizationId: string, libraryId: string, editor: NoticeEditor, id: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { title } = await this.mayChange(manager, libraryId, editor, id);
      await manager.query(`DELETE FROM "notices" WHERE "notice_id" = $1`, [id]);
      await this.log(manager, organizationId, libraryId, editor, 'NOTICE_REMOVED', id, { title });
    });
  }

  /**
   * Puts notices that have started into members' notifications, once each. In the app only: a
   * notice to everybody is not worth an email to everybody.
   */
  async sendDue(organizationId: string, libraryId: string): Promise<{ noticesSent: number; notificationsCreated: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      const today = await this.today(manager, libraryId);
      const [due]: [{ notice_id: string }[], number] = await manager.query(
        `UPDATE "notices" SET "notified_at" = NOW()
         WHERE ${HERE} AND "notify" AND "notified_at" IS NULL AND $2::date BETWEEN "starts_on" AND "ends_on"
         RETURNING "notice_id"`,
        [libraryId, today],
      );
      if (due.length === 0) return { noticesSent: 0, notificationsCreated: 0 };
      const [{ count }] = await manager.query(
        `WITH "sent" AS (
           INSERT INTO "notifications" ("user_id", "library_id", "event_type", "title", "body", "payload", "dedupe_key")
           SELECT DISTINCT ON (n."notice_id", m."user_id") m."user_id", m."library_id", 'NOTICE_POSTED', n."title", n."body",
                  jsonb_build_object('noticeId', n."notice_id"), 'notice-' || n."notice_id" || '-' || m."user_id"
           FROM "notices" n
           JOIN "library_memberships" m ON m."status" = 'ACTIVE' AND (n."library_id" IS NULL OR m."library_id" = n."library_id")
           WHERE n."notice_id" = ANY($1::uuid[])
           ORDER BY n."notice_id", m."user_id", m."joined_at"
           ON CONFLICT ("dedupe_key") DO NOTHING
           RETURNING "notification_id"
         ), "delivered" AS (
           INSERT INTO "notification_deliveries" ("notification_id", "channel", "status", "attempt_count", "sent_at")
           SELECT "notification_id", 'IN_APP', 'SENT', 1, NOW() FROM "sent"
         )
         SELECT COUNT(*)::int AS "count" FROM "sent"`,
        [due.map((n) => n.notice_id)],
      );
      return { noticesSent: due.length, notificationsCreated: count };
    });
  }

  private check(editor: NoticeEditor, dto: SaveNoticeDto) {
    if (dto.wholeOrganization && !editor.isAdmin) {
      throw new ForbiddenException('Only owners and admins can post a notice for every branch.');
    }
    if (dto.endsOn < dto.startsOn) throw new BadRequestException("The last day can't be before the first day.");
  }

  private values(libraryId: string, dto: SaveNoticeDto) {
    return [dto.wholeOrganization ? null : libraryId, dto.kind, dto.title, dto.body ?? '', dto.startsOn, dto.endsOn, dto.notify];
  }

  private async mayChange(manager: EntityManager, libraryId: string, editor: NoticeEditor, id: string) {
    const [notice] = await manager.query(`SELECT * FROM "notices" WHERE ${HERE} AND "notice_id" = $2 FOR UPDATE`, [libraryId, id]);
    if (!notice) throw new NotFoundException('That notice is gone.');
    if (!notice.library_id && !editor.isAdmin) {
      throw new ForbiddenException('This notice is for every branch: only owners and admins can change it.');
    }
    return notice as { title: string };
  }

  private async one(manager: EntityManager, libraryId: string, id: string): Promise<NoticeDto> {
    const [notice] = await manager.query(`SELECT ${COLUMNS} FROM "notices" WHERE ${HERE} AND "notice_id" = $2`, [libraryId, id]);
    if (!notice) throw new NotFoundException('That notice is gone.');
    return notice;
  }

  private async today(manager: EntityManager, libraryId: string) {
    return (await loadLibraryCalendar(manager, libraryId)).localDate(new Date());
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, editor: NoticeEditor, action: string, id: string, value: object,
  ) {
    return this.auditService.log(
      organizationId,
      { libraryId, actorUserId: editor.userId, action, entityType: 'NOTICE', entityId: id, newValue: { ...value } },
      manager,
    );
  }
}
