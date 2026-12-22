import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { StocktakeDto, StocktakeItemDto, StocktakeResult, StocktakeSummaryDto } from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AuditService } from '../audit/audit.service';
import { CompleteStocktakeDto, StocktakeScanDto } from './dto';

/** Most problems listed while counting; the saved report has them all. */
const LISTED_WHILE_OPEN = 300;

const SUMMARY = `
  SELECT t."stocktake_id" AS "stocktakeId", t."shelf_id" AS "shelfId", l."code" AS "shelfCode", t."status",
         t."started_at" AS "startedAt", t."finished_at" AS "finishedAt",
         (SELECT COUNT(*)::int FROM "stocktake_scans" s WHERE s."stocktake_id" = t."stocktake_id") AS "scanned"
  FROM "stocktakes" t LEFT JOIN "locations" l ON l."location_id" = t."shelf_id"`;

/**
 * Everything scanned in stocktake $1, and every copy that should have been.
 * Copies that changed since the count began (returned, moved, newly added) aren't called missing.
 */
const RESULTS = `
  WITH results AS (
    SELECT CASE
             WHEN c."copy_id" IS NULL THEN 'UNKNOWN'
             WHEN c."status" IN ('LOANED', 'LOST', 'WITHDRAWN') THEN 'WRONG_STATUS'
             WHEN c."home_location_id" <> s."shelf_id" THEN 'MISPLACED'
             ELSE 'FOUND'
           END AS "result",
           COALESCE(c."barcode", s."barcode") AS "barcode", c."copy_id", c."edition_id", c."status",
           c."home_location_id" AS "home_id", s."shelf_id" AS "scanned_id"
    FROM "stocktake_scans" s LEFT JOIN "book_copies" c ON c."copy_id" = s."copy_id"
    WHERE s."stocktake_id" = $1
    UNION ALL
    SELECT 'MISSING', c."barcode", c."copy_id", c."edition_id", c."status", c."home_location_id", NULL
    FROM "stocktakes" t
    JOIN "book_copies" c ON c."library_id" = t."library_id" AND (t."shelf_id" IS NULL OR c."home_location_id" = t."shelf_id")
    WHERE t."stocktake_id" = $1 AND c."status" = 'AVAILABLE' AND c."updated_at" <= t."started_at"
      AND NOT EXISTS (
        SELECT 1 FROM "stocktake_scans" s WHERE s."stocktake_id" = t."stocktake_id" AND s."copy_id" = c."copy_id"
      )
  )`;

/** Counting what is on the shelves. A count stays open until finished, so staff can stop and carry on later. */
@Injectable()
export class StocktakesService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string): Promise<StocktakeSummaryDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.query(
      `${SUMMARY} WHERE t."library_id" = $1 ORDER BY (t."status" = 'OPEN') DESC, t."started_at" DESC LIMIT 50`,
      [libraryId],
    );
  }

  async start(organizationId: string, libraryId: string, actorUserId: string, shelfId?: string): Promise<StocktakeDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      if (shelfId) await this.requireShelf(manager, libraryId, shelfId);
      const [created] = await manager.query(
        `INSERT INTO "stocktakes" ("library_id", "shelf_id", "started_by_user_id") VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING "stocktake_id"`,
        [libraryId, shelfId ?? null, actorUserId],
      );
      if (!created) {
        throw new ConflictException(
          `A count of ${shelfId ? 'this shelf' : 'the whole branch'} is already open. Carry on with that one.`,
        );
      }
      return this.read(manager, libraryId, created.stocktake_id);
    });
  }

  async get(organizationId: string, libraryId: string, stocktakeId: string): Promise<StocktakeDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.read(tenantDs.manager, libraryId, stocktakeId);
  }

  /** Scanning the same copy again moves it to the shelf it was scanned on last. */
  async scan(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    stocktakeId: string,
    dto: StocktakeScanDto,
  ): Promise<StocktakeItemDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const stocktake = await this.lockOpen(manager, libraryId, stocktakeId, 'FOR SHARE');
      const shelfId = stocktake.shelf_id ?? dto.shelfId;
      if (!shelfId) throw new BadRequestException('Choose the shelf you are counting first.');
      if (!stocktake.shelf_id) await this.requireShelf(manager, libraryId, shelfId);
      const [copy] = await manager.query(
        `SELECT "copy_id", "barcode" FROM "book_copies"
         WHERE "library_id" = $1 AND UPPER("barcode") = UPPER($2)
         ORDER BY ("barcode" = $2) DESC LIMIT 1`,
        [libraryId, dto.barcode],
      );
      const barcode = copy?.barcode ?? dto.barcode;
      await manager.query(
        `INSERT INTO "stocktake_scans" ("stocktake_id", "barcode", "copy_id", "shelf_id", "scanned_by_user_id")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("stocktake_id", "barcode")
         DO UPDATE SET "shelf_id" = EXCLUDED."shelf_id", "copy_id" = EXCLUDED."copy_id",
                       "scanned_by_user_id" = EXCLUDED."scanned_by_user_id", "scanned_at" = NOW()`,
        [stocktakeId, barcode, copy?.copy_id ?? null, shelfId, actorUserId],
      );
      return (await this.items(manager, stocktakeId, `r."barcode" = $2 AND r."result" <> 'MISSING'`, 1, [barcode]))[0];
    });
  }

  /** Saves the report and, if asked, marks missing copies lost and rehomes misplaced ones. */
  async complete(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    stocktakeId: string,
    dto: CompleteStocktakeDto,
  ): Promise<StocktakeDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      await this.lockOpen(manager, libraryId, stocktakeId, 'FOR UPDATE');
      // Nothing may be lent or moved between reading the results and acting on them.
      await manager.query(
        `${RESULTS} SELECT c."copy_id" FROM "book_copies" c
         WHERE c."copy_id" IN (SELECT "copy_id" FROM results WHERE "result" IN ('MISSING', 'MISPLACED'))
         ORDER BY c."copy_id" FOR UPDATE`,
        [stocktakeId],
      );
      const counts = await this.counts(manager, stocktakeId);
      const items = await this.items(manager, stocktakeId, `r."result" <> 'FOUND'`, null);

      const change = async (result: StocktakeResult, set: string, before: string, after: string): Promise<number> => {
        const [{ count }] = await manager.query(
          `${RESULTS}, changed AS (
             UPDATE "book_copies" c SET ${set}, "updated_at" = NOW()
             FROM results r WHERE r."copy_id" = c."copy_id" AND r."result" = $2
             RETURNING c."copy_id", c."barcode", r."home_id", r."scanned_id"
           ), logged AS (
             INSERT INTO "system_audit_logs"
               ("library_id", "actor_user_id", "action", "entity_type", "entity_id", "old_value", "new_value")
             SELECT $3, $4, 'UPDATE_COPY', 'BOOK_COPY', "copy_id", ${before},
                    ${after} || jsonb_build_object('barcode', "barcode", 'stocktakeId', $1::text)
             FROM changed RETURNING 1
           )
           SELECT COUNT(*)::int AS "count" FROM logged`,
          [stocktakeId, result, libraryId, actorUserId],
        );
        return count;
      };
      const markedLost = dto.markMissingLost
        ? await change('MISSING', `"status" = 'LOST'`, `'{"status":"AVAILABLE"}'::jsonb`, `'{"status":"LOST"}'::jsonb`)
        : 0;
      const moved = dto.moveMisplaced
        ? await change(
            'MISPLACED',
            `"home_location_id" = r."scanned_id",
             "current_location_id" = CASE WHEN c."status" = 'ON_HOLD' THEN c."current_location_id" ELSE r."scanned_id" END`,
            `jsonb_build_object('home_location_id', "home_id")`,
            `jsonb_build_object('home_location_id', "scanned_id")`,
          )
        : 0;

      await manager.query(
        `UPDATE "stocktakes" SET "status" = 'COMPLETED', "finished_at" = NOW(), "result" = $2 WHERE "stocktake_id" = $1`,
        [stocktakeId, JSON.stringify({ counts, items, markedLost, moved })],
      );
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'COMPLETE_STOCKTAKE',
          entityType: 'STOCKTAKE',
          entityId: stocktakeId,
          newValue: { counts, markedLost, moved },
        },
        manager,
      );
      return this.read(manager, libraryId, stocktakeId);
    });
  }

  async cancel(organizationId: string, libraryId: string, actorUserId: string, stocktakeId: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      await this.lockOpen(manager, libraryId, stocktakeId, 'FOR UPDATE');
      const counts = await this.counts(manager, stocktakeId);
      await manager.query(
        `UPDATE "stocktakes" SET "status" = 'CANCELLED', "finished_at" = NOW(), "result" = $2 WHERE "stocktake_id" = $1`,
        [stocktakeId, JSON.stringify({ counts, items: [], markedLost: 0, moved: 0 })],
      );
      await this.auditService.log(
        organizationId,
        { libraryId, actorUserId, action: 'CANCEL_STOCKTAKE', entityType: 'STOCKTAKE', entityId: stocktakeId },
        manager,
      );
      return { cancelled: true };
    });
  }

  private async read(manager: EntityManager, libraryId: string, stocktakeId: string): Promise<StocktakeDto> {
    const [summary] = await manager.query(`${SUMMARY} WHERE t."library_id" = $1 AND t."stocktake_id" = $2`, [
      libraryId,
      stocktakeId,
    ]);
    if (!summary) throw new NotFoundException('That stocktake no longer exists.');
    if (summary.status !== 'OPEN') {
      const [{ result }] = await manager.query(`SELECT "result" FROM "stocktakes" WHERE "stocktake_id" = $1`, [stocktakeId]);
      return { ...summary, ...result, truncated: false };
    }
    const counts = await this.counts(manager, stocktakeId);
    const items = await this.items(manager, stocktakeId, `r."result" <> 'FOUND'`, LISTED_WHILE_OPEN);
    const problems = counts.MISPLACED + counts.WRONG_STATUS + counts.UNKNOWN + counts.MISSING;
    return { ...summary, counts, items, truncated: problems > items.length, markedLost: 0, moved: 0 };
  }

  private async counts(manager: EntityManager, stocktakeId: string): Promise<Record<StocktakeResult, number>> {
    const rows: { result: StocktakeResult; n: number }[] = await manager.query(
      `${RESULTS} SELECT "result", COUNT(*)::int AS "n" FROM results GROUP BY "result"`,
      [stocktakeId],
    );
    const counts = { FOUND: 0, MISPLACED: 0, WRONG_STATUS: 0, UNKNOWN: 0, MISSING: 0 };
    for (const { result, n } of rows) counts[result] = n;
    return counts;
  }

  private items(
    manager: EntityManager,
    stocktakeId: string,
    where: string,
    limit: number | null,
    params: unknown[] = [],
  ): Promise<StocktakeItemDto[]> {
    return manager.query(
      `${RESULTS}
       SELECT r."result", r."barcode", r."copy_id" AS "copyId", b."title" AS "bookTitle", r."status" AS "copyStatus",
              home."code" AS "homeShelf", scanned."code" AS "scannedShelf"
       FROM results r
       LEFT JOIN "book_editions" e ON e."edition_id" = r."edition_id"
       LEFT JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "locations" home ON home."location_id" = r."home_id"
       LEFT JOIN "locations" scanned ON scanned."location_id" = r."scanned_id"
       WHERE ${where}
       ORDER BY (r."result" = 'MISSING'), r."result", home."code", b."title", r."barcode"
       ${limit === null ? '' : `LIMIT ${limit}`}`,
      [stocktakeId, ...params],
    );
  }

  private async lockOpen(manager: EntityManager, libraryId: string, stocktakeId: string, lock: 'FOR SHARE' | 'FOR UPDATE') {
    const [stocktake] = await manager.query(
      `SELECT * FROM "stocktakes" WHERE "library_id" = $1 AND "stocktake_id" = $2 ${lock}`,
      [libraryId, stocktakeId],
    );
    if (!stocktake) throw new NotFoundException('That stocktake no longer exists.');
    if (stocktake.status !== 'OPEN') throw new ConflictException('This stocktake is already finished.');
    return stocktake;
  }

  private async requireShelf(manager: EntityManager, libraryId: string, shelfId: string) {
    const [shelf] = await manager.query(
      `SELECT 1 FROM "locations" WHERE "location_id" = $1 AND "library_id" = $2 AND "location_type" = 'SHELF'`,
      [shelfId, libraryId],
    );
    if (!shelf) throw new NotFoundException('That shelf is not in this library.');
  }
}
