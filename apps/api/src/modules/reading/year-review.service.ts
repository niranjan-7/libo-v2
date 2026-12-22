import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel, YearReviewDto } from '@library/contracts';
import { inQuietHours } from '../circulation/loan-reminders.service';
import { isLinkedChild } from '../family/family-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const TOP = 3;
/** Each book the reader ($1) returned in a year, once, in the time zone $2, while keeping a history. */
const FINISHED = `SELECT e."book_id", EXTRACT(YEAR FROM l."returned_at" AT TIME ZONE $2)::int AS "year",
    EXTRACT(MONTH FROM MIN(l."returned_at") AT TIME ZONE $2)::int AS "month"
  FROM "loans" l JOIN "book_copies" c USING ("copy_id") JOIN "book_editions" e USING ("edition_id")
  WHERE l."reader_user_id" = $1 AND l."status" = 'RETURNED' AND l."in_reader_history"
    AND COALESCE((SELECT h."keep_history" FROM "reading_preferences" h WHERE h."user_id" = $1), TRUE)
  GROUP BY 1, 2`;

/** A reader's year in books, from their own reading history. Only ever for themselves. */
@Injectable()
export class YearReviewService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** For any past year with books in it, and for this one from December. */
  async get(organizationId: string, libraryId: string, userId: string, wanted?: number, now = new Date()): Promise<YearReviewDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const calendar = await loadLibraryCalendar(db, libraryId);
    const [thisYear, month] = calendar.localDate(now).split('-').map(Number);
    const last = month === 12 ? thisYear : thisYear - 1;
    const params = [userId, calendar.timeZone];
    const rows: { year: number }[] = await db.query(`SELECT DISTINCT "year" FROM (${FINISHED}) f WHERE "year" <= $3 ORDER BY "year" DESC`, [...params, last]);
    const years = rows.map((r) => r.year);
    const year = wanted ?? years[0] ?? last;
    if (wanted !== undefined && !years.includes(wanted)) throw new NotFoundException(`There is no review of ${wanted}.`);

    const of = `WITH f AS (SELECT * FROM (${FINISHED}) x WHERE x."year" = $3)`;
    const one = async (sql: string) => (await db.query(`${of} ${sql}`, [...params, year]))[0] ?? null;
    const top = (table: string, link: string, id: string) =>
      db.query(
        `${of} SELECT n."name", COUNT(*)::int AS "books" FROM f JOIN "${link}" USING ("book_id") JOIN "${table}" n USING ("${id}")
         GROUP BY n."name" ORDER BY "books" DESC, n."name" LIMIT ${TOP}`,
        [...params, year],
      );
    const [count, topGenres, topAuthors, longest, favourite, busiestMonth] = await Promise.all([
      one(`SELECT COUNT(*)::int AS "books" FROM f`),
      top('categories', 'book_categories', 'category_id'),
      top('authors', 'book_authors', 'author_id'),
      one(`SELECT b."book_id" AS "bookId", b."title", MAX(e."page_count") AS "pages" FROM f JOIN "books" b USING ("book_id") JOIN "book_editions" e USING ("book_id")
           WHERE e."page_count" IS NOT NULL GROUP BY b."book_id" ORDER BY "pages" DESC, b."title" LIMIT 1`),
      one(`SELECT b."book_id" AS "bookId", b."title", r."rating" FROM f JOIN "books" b USING ("book_id") JOIN "reviews" r ON r."book_id" = b."book_id" AND r."user_id" = $1
           ORDER BY r."rating" DESC, r."created_at" DESC LIMIT 1`),
      one(`SELECT "month", COUNT(*)::int AS "books" FROM f GROUP BY "month" ORDER BY "books" DESC, "month" LIMIT 1`),
    ]);
    return { year, years, books: count.books, topGenres, topAuthors, longest, favourite, busiestMonth };
  }

  /** In December, tells each reader once that theirs is ready. In the app only, and not about children's cards. */
  async announce(organizationId: string, libraryId: string, now = new Date()): Promise<{ announced: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const calendar = await loadLibraryCalendar(db, libraryId);
    const [year, month] = calendar.localDate(now).split('-').map(Number);
    if (month !== 12 || inQuietHours(now, calendar.timeZone)) return { announced: 0 };
    const readers: { user_id: string }[] = await db.query(
      `SELECT m."user_id" FROM "library_memberships" m
       WHERE m."library_id" = $1 AND m."status" = 'ACTIVE' AND NOT ${isLinkedChild('m."user_id"')}
         AND EXISTS (SELECT 1 FROM "loans" l WHERE l."reader_user_id" = m."user_id" AND l."library_id" = $1 AND l."status" = 'RETURNED' AND l."in_reader_history"
                     AND EXTRACT(YEAR FROM l."returned_at" AT TIME ZONE $2) = $3)
         AND NOT EXISTS (SELECT 1 FROM "reading_preferences" h WHERE h."user_id" = m."user_id" AND NOT h."keep_history")
         AND NOT EXISTS (SELECT 1 FROM "notifications" n WHERE n."dedupe_key" = 'year-review:' || $3 || ':' || m."user_id")`,
      [libraryId, calendar.timeZone, year],
    );
    for (const { user_id: userId } of readers) {
      await this.notificationsService.createNotification(organizationId, {
        userId,
        libraryId,
        eventType: 'YEAR_REVIEW_READY',
        title: `Your ${year} in books`,
        body: `See what you read this year: your genres, your authors and your favourite. Only you can see it, unless you share it.`,
        dedupeKey: `year-review:${year}:${userId}`,
        payload: { year },
        channels: [NotificationChannel.IN_APP],
      });
    }
    return { announced: readers.length };
  }
}
