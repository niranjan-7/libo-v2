import { Injectable } from '@nestjs/common';
import { TrendsDto } from '@library/contracts';
import { DataSource } from 'typeorm';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const KEEP_MS = 60 * 60 * 1000;
const TOP_GENRES = 8;
const BUSY_DAYS = 90;
/**
 * The last twelve months of the library's own calendar, this one included; $1 is the library, $2 its time zone, $3 today.
 * Timestamps without a zone throughout: a plain date would be read in the database server's own time zone.
 */
const MONTHS = `generate_series(date_trunc('month', $3::timestamp) - INTERVAL '11 months', date_trunc('month', $3::timestamp), INTERVAL '1 month') AS "m"`;
const FIRST_MONTH = `((date_trunc('month', $3::timestamp) - INTERVAL '11 months') AT TIME ZONE $2)`;

/**
 * How a library is doing over the past year. The counts read a year of loans, so an answer is kept for an
 * hour (in this API instance); people asking at the same moment share one count.
 */
@Injectable()
export class TrendsService {
  private readonly kept = new Map<string, { until: number; answer: Promise<TrendsDto> }>();

  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  get(organizationId: string, libraryId: string, now = new Date()): Promise<TrendsDto> {
    const key = `${organizationId}/${libraryId}`;
    const known = this.kept.get(key);
    if (known && known.until > now.getTime()) return known.answer;
    for (const [k, { until }] of this.kept) if (until <= now.getTime()) this.kept.delete(k);
    const answer = this.count(organizationId, libraryId, now);
    this.kept.set(key, { until: now.getTime() + KEEP_MS, answer });
    answer.catch(() => this.kept.delete(key)); // a failure isn't worth keeping
    return answer;
  }

  private async count(organizationId: string, libraryId: string, now: Date): Promise<TrendsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const calendar = await loadLibraryCalendar(db, libraryId);
    const params = [libraryId, calendar.timeZone, calendar.localDate(now)];
    const [months, busiest, genres, [fines], [holds]] = await Promise.all([
      this.months(db, params),
      db.query(
        `SELECT EXTRACT(DOW FROM t."at")::int AS "weekday", EXTRACT(HOUR FROM t."at")::int AS "hour", COUNT(*)::int AS "count" FROM (
           SELECT "checked_out_at" AT TIME ZONE $2 AS "at" FROM "loans" WHERE "library_id" = $1
           UNION ALL SELECT "returned_at" AT TIME ZONE $2 FROM "loans" WHERE "library_id" = $1 AND "returned_at" IS NOT NULL
         ) t WHERE t."at" >= $3::date - ${BUSY_DAYS} AND t."at" < $3::date + 1 GROUP BY 1, 2 ORDER BY 1, 2`,
        params,
      ),
      db.query(
        `SELECT g."name", COUNT(*)::int AS "loans" FROM "loans" l
         JOIN "book_copies" c USING ("copy_id") JOIN "book_editions" e USING ("edition_id")
         JOIN "book_categories" bc USING ("book_id") JOIN "categories" g USING ("category_id")
         WHERE l."library_id" = $1 AND l."checked_out_at" >= ${FIRST_MONTH}
         GROUP BY g."name" ORDER BY "loans" DESC, g."name" LIMIT ${TOP_GENRES}`,
        params,
      ),
      db.query(
        `SELECT COALESCE(SUM("amount"), 0)::float AS "charged",
                COALESCE(SUM("amount" - "outstanding_amount") FILTER (WHERE "status" <> 'WAIVED'), 0)::float AS "collected",
                COALESCE(SUM("amount") FILTER (WHERE "status" = 'WAIVED'), 0)::float AS "waived"
         FROM "fines" WHERE "library_id" = $1 AND "created_at" >= ${FIRST_MONTH}`,
        params,
      ),
      db.query(
        `SELECT COUNT(*)::int AS "ready", PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM "ready_at" - "created_at") / 86400)::float AS "medianDays"
         FROM "reservations" WHERE "library_id" = $1 AND "ready_at" >= ${FIRST_MONTH}`,
        params,
      ),
    ]);
    return { countedAt: now.toISOString(), months, busiest, genres, fines, holds };
  }

  private months(db: DataSource, params: string[]): Promise<TrendsDto['months']> {
    const perMonth = (column: string, table: string, value: string) =>
      `LEFT JOIN (SELECT date_trunc('month', "${column}" AT TIME ZONE $2) AS "m", ${value} FROM "${table}"
         WHERE "library_id" = $1 AND "${column}" >= ${FIRST_MONTH} GROUP BY 1)`;
    return db.query(
      `SELECT to_char(m."m", 'YYYY-MM') AS "month", COALESCE(l."n", 0) AS "loans", h."days" AS "holdDays"
       FROM ${MONTHS}("m")
       ${perMonth('checked_out_at', 'loans', 'COUNT(*)::int AS "n"')} l ON l."m" = m."m"
       ${perMonth('ready_at', 'reservations', `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM "ready_at" - "created_at") / 86400)::float AS "days"`)} h ON h."m" = m."m"
       ORDER BY m."m"`,
      params,
    );
  }
}
