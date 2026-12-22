import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PeriodicalDto, PeriodicalFrequency } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { addCopies, findOrCreate } from '../catalog/catalog-rows';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { CheckInIssueDto, SavePeriodicalDto } from './periodicals.dto';

/** When the one after comes, as an SQL interval, and how many days late an issue may be before staff are told */
const RHYTHM: Record<PeriodicalFrequency, { step: string; grace: number }> = {
  DAILY: { step: '1 day', grace: 1 },
  WEEKLY: { step: '7 days', grace: 2 },
  FORTNIGHTLY: { step: '14 days', grace: 3 },
  MONTHLY: { step: '1 month', grace: 7 },
  QUARTERLY: { step: '3 months', grace: 14 },
};
const byFrequency = (value: (r: (typeof RHYTHM)[PeriodicalFrequency]) => string) =>
  `CASE p."frequency" ${Object.entries(RHYTHM).map(([name, r]) => `WHEN '${name}' THEN ${value(r)}`).join(' ')} END`;
const STEP = byFrequency((r) => `INTERVAL '${r.step}'`);
const GRACE = byFrequency((r) => String(r.grace));
const FORMAT = { MAGAZINE: 'Magazine', NEWSPAPER: 'Newspaper' };
const REPLACEMENT_COST = 50;

interface PeriodicalRow {
  periodical_id: string;
  book_id: string;
  kind: keyof typeof FORMAT;
  library_only: boolean;
  shelf_location_id: string;
  due: string;
}

/** Subscriptions. Issues are checked in as they arrive and become copies like any other. */
@Injectable()
export class PeriodicalsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string): Promise<PeriodicalDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const today = (await loadLibraryCalendar(db, libraryId)).localDate(new Date());
    return db.query(
      `SELECT p."periodical_id" AS "periodicalId", p."book_id" AS "bookId", b."title", p."kind", p."frequency", p."next_due_on"::text AS "nextDueOn",
              p."library_only" AS "libraryOnly", p."archive_after_months" AS "archiveAfterMonths", p."shelf_location_id" AS "shelfId", s."code" AS "shelfCode",
              COALESCE((SELECT u."name" FROM "book_editions" e JOIN "publishers" u USING ("publisher_id") WHERE e."book_id" = b."book_id"
                        ORDER BY e."created_at" DESC LIMIT 1), '') AS "publisher",
              p."next_due_on" + ${GRACE} < $2::date AS "late",
              COALESCE((SELECT jsonb_agg(jsonb_build_object('issueId', i."issue_id", 'label', i."label", 'dueOn', i."due_on") ORDER BY i."due_on" DESC)
                FROM "periodical_issues" i WHERE i."periodical_id" = p."periodical_id" AND i."status" = 'MISSING'), '[]') AS "missing",
              (SELECT COUNT(*)::int FROM "periodical_issues" i WHERE i."periodical_id" = p."periodical_id" AND i."status" = 'RECEIVED') AS "received",
              (SELECT MAX(i."received_at") FROM "periodical_issues" i WHERE i."periodical_id" = p."periodical_id") AS "lastReceivedAt"
       FROM "periodicals" p JOIN "books" b USING ("book_id") JOIN "locations" s ON s."location_id" = p."shelf_location_id"
       WHERE p."library_id" = $1 AND p."ended_at" IS NULL ORDER BY "late" DESC, b."title"`,
      [libraryId, today],
    );
  }

  async create(organizationId: string, libraryId: string, staffUserId: string, dto: SavePeriodicalDto): Promise<{ periodicalId: string }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      await this.checkShelf(manager, libraryId, dto.shelfId);
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('periodicals'))`);
      // Another branch may take it too, and one taken before may be started again: then it's the same book.
      const [known] = await manager.query(
        `SELECT p."book_id" AS "bookId", bool_or(p."library_id" = $2) AS "here", bool_or(p."library_id" = $2 AND p."ended_at" IS NULL) AS "running"
         FROM "periodicals" p JOIN "books" b USING ("book_id") WHERE LOWER(b."title") = LOWER($1) GROUP BY p."book_id"
         ORDER BY "here" DESC LIMIT 1`,
        [dto.title, libraryId],
      );
      if (known?.running) throw new ConflictException(`This library already takes "${dto.title}".`);
      const bookId = known?.bookId ?? (await this.newBook(manager, dto));
      const [{ id }] = await manager.query(
        `INSERT INTO "periodicals" ("library_id", "book_id", "kind", "frequency", "next_due_on", "library_only", "archive_after_months", "shelf_location_id", "created_by_user_id")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT ("library_id", "book_id") DO UPDATE SET "kind" = $3, "frequency" = $4, "next_due_on" = $5, "library_only" = $6,
           "archive_after_months" = $7, "shelf_location_id" = $8, "ended_at" = NULL
         RETURNING "periodical_id" AS "id"`,
        [libraryId, bookId, dto.kind, dto.frequency, dto.nextDueOn, dto.libraryOnly, dto.archiveAfterMonths, dto.shelfId, staffUserId],
      );
      await this.log(manager, organizationId, libraryId, staffUserId, 'PERIODICAL_ADDED', id, { title: dto.title });
      return { periodicalId: id };
    });
  }

  async update(organizationId: string, libraryId: string, staffUserId: string, id: string, dto: SavePeriodicalDto): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { book_id: bookId } = await this.lock(manager, libraryId, id);
      await this.checkShelf(manager, libraryId, dto.shelfId);
      await manager.query(
        `UPDATE "periodicals" SET "kind" = $2, "frequency" = $3, "next_due_on" = $4, "library_only" = $5, "archive_after_months" = $6, "shelf_location_id" = $7
         WHERE "periodical_id" = $1`,
        [id, dto.kind, dto.frequency, dto.nextDueOn, dto.libraryOnly, dto.archiveAfterMonths, dto.shelfId],
      );
      await manager.query(`UPDATE "books" SET "title" = $2 WHERE "book_id" = $1 AND "title" <> $2`, [bookId, dto.title]);
      await this.log(manager, organizationId, libraryId, staffUserId, 'PERIODICAL_CHANGED', id, { ...dto });
    });
  }

  /** No more issues are expected. Those here stay. */
  async end(organizationId: string, libraryId: string, staffUserId: string, id: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.lock(manager, libraryId, id);
      await manager.query(`UPDATE "periodicals" SET "ended_at" = NOW() WHERE "periodical_id" = $1`, [id]);
      await this.log(manager, organizationId, libraryId, staffUserId, 'PERIODICAL_ENDED', id, {});
    });
  }

  async checkIn(organizationId: string, libraryId: string, staffUserId: string, id: string, dto: CheckInIssueDto): Promise<{ barcodes: string[] }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      const periodical = await this.lock(manager, libraryId, id);
      let due = periodical.due;
      if (dto.issueId) {
        const [issue] = await manager.query(
          `SELECT "due_on"::text AS "due" FROM "periodical_issues" WHERE "issue_id" = $1 AND "periodical_id" = $2 AND "status" = 'MISSING'`,
          [dto.issueId, id],
        );
        if (!issue) throw new ConflictException('This issue has already been checked in.');
        due = issue.due;
      }
      const editionId = await this.edition(manager, periodical, due, dto.label);
      const barcodes = await addCopies(manager, libraryId, editionId, periodical.shelf_location_id, dto.copies, { referenceOnly: periodical.library_only });
      await manager.query(
        `INSERT INTO "periodical_issues" ("periodical_id", "due_on", "label", "status", "received_at", "edition_id") VALUES ($1, $2, $3, 'RECEIVED', NOW(), $4)
         ON CONFLICT ("periodical_id", "due_on") DO UPDATE SET "label" = $3, "status" = 'RECEIVED', "received_at" = NOW(), "edition_id" = $4`,
        [id, due, dto.label, editionId],
      );
      if (!dto.issueId) await this.expectNext(manager, id);
      await this.log(manager, organizationId, libraryId, staffUserId, 'ISSUE_CHECKED_IN', id, { label: dto.label, barcodes });
      return { barcodes };
    });
  }

  /** The expected issue didn't come: it stays on a list, and the next one is expected. */
  async markMissing(organizationId: string, libraryId: string, staffUserId: string, id: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { due } = await this.lock(manager, libraryId, id);
      await manager.query(
        `INSERT INTO "periodical_issues" ("periodical_id", "due_on", "label", "status") VALUES ($1, $2::date, to_char($2::date, 'FMDD Mon YYYY'), 'MISSING')
         ON CONFLICT DO NOTHING`,
        [id, due],
      );
      await this.expectNext(manager, id);
      await this.log(manager, organizationId, libraryId, staffUserId, 'ISSUE_MISSING', id, { due });
    });
  }

  /** Takes old issues out of use. One that is out or set aside waits until it is back on the shelf. */
  async archiveOld(organizationId: string, libraryId: string, now = new Date()): Promise<{ copiesWithdrawn: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const today = (await loadLibraryCalendar(db, libraryId)).localDate(now);
    return db.transaction(async (manager) => {
      const old: { issue_id: string; edition_id: string }[] = await manager.query(
        `SELECT i."issue_id", i."edition_id" FROM "periodical_issues" i JOIN "periodicals" p USING ("periodical_id")
         WHERE p."library_id" = $1 AND i."status" = 'RECEIVED' AND i."archived_at" IS NULL
           AND i."due_on" < $2::date - make_interval(months => p."archive_after_months") FOR UPDATE OF i`,
        [libraryId, today],
      );
      if (old.length === 0) return { copiesWithdrawn: 0 };
      const [, copiesWithdrawn] = await manager.query(
        `UPDATE "book_copies" SET "status" = 'WITHDRAWN', "updated_at" = NOW()
         WHERE "library_id" = $1 AND "edition_id" = ANY($2::uuid[]) AND "status" IN ('AVAILABLE', 'DAMAGED')`,
        [libraryId, old.map((i) => i.edition_id)],
      );
      await manager.query(
        `UPDATE "periodical_issues" i SET "archived_at" = NOW() WHERE i."issue_id" = ANY($2::uuid[]) AND NOT EXISTS (
           SELECT 1 FROM "book_copies" c WHERE c."edition_id" = i."edition_id" AND c."library_id" = $1 AND c."status" NOT IN ('WITHDRAWN', 'LOST'))`,
        [libraryId, old.map((i) => i.issue_id)],
      );
      return { copiesWithdrawn };
    });
  }

  private async newBook(manager: EntityManager, dto: SavePeriodicalDto): Promise<string> {
    const [{ book_id: bookId }] = await manager.query(`INSERT INTO "books" ("title", "status") VALUES ($1, 'ACTIVE') RETURNING "book_id"`, [dto.title]);
    const categoryId = await findOrCreate(manager, 'categories', 'category_id', `${FORMAT[dto.kind]}s`);
    await manager.query(`INSERT INTO "book_categories" ("book_id", "category_id") VALUES ($1, $2)`, [bookId, categoryId]);
    const publisher = dto.publisher || dto.title;
    const authorId = await findOrCreate(manager, 'authors', 'author_id', publisher);
    await manager.query(`INSERT INTO "book_authors" ("book_id", "author_id") VALUES ($1, $2)`, [bookId, authorId]);
    return bookId;
  }

  /** The issue as an edition, shared with other branches that take the same one. */
  private async edition(manager: EntityManager, { book_id: bookId, kind }: PeriodicalRow, due: string, label: string): Promise<string> {
    const [known] = await manager.query(
      `SELECT "edition_id" AS "id" FROM "book_editions" WHERE "book_id" = $1 AND "publication_date" = $2 AND "edition_label" = $3`,
      [bookId, due, label],
    );
    if (known) return known.id;
    const [{ name }] = await manager.query(
      `SELECT a."name" FROM "book_authors" ba JOIN "authors" a USING ("author_id") WHERE ba."book_id" = $1 LIMIT 1`,
      [bookId],
    );
    const publisherId = await findOrCreate(manager, 'publishers', 'publisher_id', name);
    const [{ id }] = await manager.query(
      `INSERT INTO "book_editions" ("book_id", "publisher_id", "edition_label", "format", "publication_date", "replacement_cost")
       VALUES ($1, $2, $3, $4, $5, ${REPLACEMENT_COST}) RETURNING "edition_id" AS "id"`,
      [bookId, publisherId, label, FORMAT[kind], due],
    );
    return id;
  }

  private async lock(manager: EntityManager, libraryId: string, id: string): Promise<PeriodicalRow> {
    const [row] = await manager.query(
      `SELECT *, "next_due_on"::text AS "due" FROM "periodicals" WHERE "library_id" = $1 AND "periodical_id" = $2 AND "ended_at" IS NULL FOR UPDATE`,
      [libraryId, id],
    );
    if (!row) throw new NotFoundException('That subscription is gone.');
    return row;
  }

  private async expectNext(manager: EntityManager, id: string) {
    await manager.query(`UPDATE "periodicals" p SET "next_due_on" = (p."next_due_on" + ${STEP})::date WHERE "periodical_id" = $1`, [id]);
  }

  private async checkShelf(manager: EntityManager, libraryId: string, shelfId: string) {
    const [shelf] = await manager.query(
      `SELECT 1 FROM "locations" WHERE "location_id" = $1 AND "library_id" = $2 AND "location_type" = 'SHELF'`,
      [shelfId, libraryId],
    );
    if (!shelf) throw new BadRequestException('That shelf is not in this library.');
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, id: string, newValue: object,
  ) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'PERIODICAL', entityId: id, newValue }, manager);
  }
}
