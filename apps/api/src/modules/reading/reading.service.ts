import { ConflictException, Injectable } from '@nestjs/common';
import { ReadingHistoryItemDto, ReadingYearDto } from '@library/contracts';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { toCsv } from '../reports/csv';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

/** Unless the library's policy says otherwise */
const FORGET_AFTER_YEARS = 2;

/** A reader's returned loans that they haven't cleared; $1 is the reader, $2 the time zone. */
const HISTORY = `
  FROM "loans" l
  JOIN "libraries" lib ON lib.library_id = l.library_id
  JOIN "book_copies" c ON c.copy_id = l.copy_id
  JOIN "book_editions" e ON e.edition_id = c.edition_id
  JOIN "books" b ON b.book_id = e.book_id
  WHERE l.reader_user_id = $1 AND l.status = 'RETURNED' AND l.returned_at IS NOT NULL AND l.in_reader_history`;
const YEAR = `EXTRACT(YEAR FROM l.returned_at AT TIME ZONE $2)::int`;

/**
 * A reader's own reading, built from returned loans across the organization's
 * libraries. Only ever read for the signed-in reader; no staff route uses it.
 */
@Injectable()
export class ReadingService {
  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  async getYear(organizationId: string, libraryId: string, userId: string, year?: number): Promise<ReadingYearDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const { timeZone, currentYear } = await this.clock(organizationId, libraryId);
    const shown = year ?? currentYear;
    const empty: ReadingYearDto = {
      year: shown,
      currentYear,
      years: [currentYear],
      keepHistory: false,
      goal: null,
      booksFinished: 0,
      genres: [],
      items: [],
    };
    if (!(await this.keepsHistory(organizationId, userId))) return empty;

    const [years, items, [goal]] = await Promise.all([
      tenantDs.query(`SELECT DISTINCT ${YEAR} AS year ${HISTORY}`, [userId, timeZone]),
      this.items(organizationId, userId, timeZone, shown),
      tenantDs.query(`SELECT "target" FROM "reading_goals" WHERE "user_id" = $1 AND "year" = $2`, [userId, shown]),
    ]);

    // A book read twice in a year is one book towards the goal.
    const books = new Map(items.map((item) => [item.bookId, item]));
    const genres = new Map<string, number>();
    for (const { categoryName } of books.values()) {
      const name = categoryName ?? 'Other';
      genres.set(name, (genres.get(name) ?? 0) + 1);
    }
    return {
      ...empty,
      keepHistory: true,
      years: [...new Set<number>([currentYear, ...years.map((r: any) => r.year)])].sort((a, b) => b - a),
      goal: goal ? { target: goal.target, finished: books.size } : null,
      booksFinished: books.size,
      genres: [...genres]
        .map(([name, count]) => ({ name, books: count }))
        .sort((a, b) => b.books - a.books || a.name.localeCompare(b.name)),
      items,
    };
  }

  async historyCsv(organizationId: string, libraryId: string, userId: string): Promise<{ csv: string; today: string }> {
    const { timeZone, today } = await this.clock(organizationId, libraryId);
    const items = (await this.keepsHistory(organizationId, userId))
      ? await this.items(organizationId, userId, timeZone)
      : [];
    const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const csv = toCsv(
      ['Title', 'Author', 'Genre', 'Library', 'Borrowed', 'Returned'],
      items.map((i) => [
        i.title,
        i.authorName,
        i.categoryName,
        i.libraryName,
        day.format(new Date(i.checkedOutAt)),
        day.format(new Date(i.returnedAt)),
      ]),
    );
    return { csv, today };
  }

  /** Sets this year's goal, or removes it with null. */
  async setGoal(organizationId: string, libraryId: string, userId: string, target: number | null): Promise<ReadingYearDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const { currentYear } = await this.clock(organizationId, libraryId);
    if (target === null) {
      await tenantDs.query(`DELETE FROM "reading_goals" WHERE "user_id" = $1 AND "year" = $2`, [userId, currentYear]);
    } else {
      if (!(await this.keepsHistory(organizationId, userId))) {
        throw new ConflictException('Turn your reading history on to follow a goal');
      }
      await tenantDs.query(
        `INSERT INTO "reading_goals" ("user_id", "year", "target") VALUES ($1, $2, $3)
         ON CONFLICT ("user_id", "year") DO UPDATE SET "target" = EXCLUDED."target", "updated_at" = NOW()`,
        [userId, currentYear, target],
      );
    }
    return this.getYear(organizationId, libraryId, userId);
  }

  /** While off, nothing is shown, and books returned meanwhile stay out for good (LoansService.returnCopy). */
  async setKeepHistory(organizationId: string, libraryId: string, userId: string, keep: boolean): Promise<ReadingYearDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(
      `INSERT INTO "reading_preferences" ("user_id", "keep_history") VALUES ($1, $2)
       ON CONFLICT ("user_id") DO UPDATE SET "keep_history" = EXCLUDED."keep_history", "updated_at" = NOW()`,
      [userId, keep],
    );
    return this.getYear(organizationId, libraryId, userId);
  }

  /** Takes every returned loan out of the reader's history. The library's own loan records are untouched. */
  async clearHistory(organizationId: string, libraryId: string, userId: string): Promise<ReadingYearDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(
      `UPDATE "loans" SET "in_reader_history" = FALSE
       WHERE "reader_user_id" = $1 AND "status" = 'RETURNED' AND "in_reader_history"`,
      [userId],
    );
    return this.getYear(organizationId, libraryId, userId);
  }

  /**
   * Removes the borrower from loans returned longer ago than the library keeps
   * (two years, unless its policy says otherwise) with every fine on them settled, unless the loan is in a history its reader keeps. The loan itself
   * stays, so statistics don't change. This can't be undone.
   */
  async forgetOldBorrowers(organizationId: string, libraryId: string): Promise<{ borrowersRemoved: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [, borrowersRemoved] = await tenantDs.query(
      `UPDATE "loans" l SET "reader_user_id" = NULL, "reservation_id" = NULL, "in_reader_history" = FALSE
       WHERE l.library_id = $1 AND l.reader_user_id IS NOT NULL AND l.status = 'RETURNED'
         AND l.returned_at < NOW() - make_interval(years => COALESCE((
           SELECT (s.value->>'loanHistoryYears')::int FROM "library_settings" s
           WHERE s.library_id = $1 AND s.setting_key = 'circulation_policy'
         ), $2))
         AND (NOT l.in_reader_history OR EXISTS (
           SELECT 1 FROM "reading_preferences" p WHERE p.user_id = l.reader_user_id AND NOT p.keep_history
         ))
         AND NOT EXISTS (
           SELECT 1 FROM "fines" f WHERE f.loan_id = l.loan_id AND f.status IN ('UNPAID', 'PARTIALLY_PAID')
         )`,
      [libraryId, FORGET_AFTER_YEARS],
    );
    return { borrowersRemoved };
  }

  private async keepsHistory(organizationId: string, userId: string): Promise<boolean> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(`SELECT "keep_history" FROM "reading_preferences" WHERE "user_id" = $1`, [userId]);
    return rows[0]?.keep_history ?? true;
  }

  private async clock(organizationId: string, libraryId: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const calendar = await loadLibraryCalendar(tenantDs, libraryId);
    const today = calendar.localDate(new Date());
    return { timeZone: calendar.timeZone, today, currentYear: Number(today.slice(0, 4)) };
  }

  private async items(
    organizationId: string,
    userId: string,
    timeZone: string,
    year?: number,
  ): Promise<ReadingHistoryItemDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(
      `SELECT l.loan_id, l.checked_out_at, l.returned_at, lib.name AS library_name, b.book_id, b.title, b.cover_url,
         (SELECT a.name FROM "authors" a JOIN "book_authors" ba ON ba.author_id = a.author_id
           WHERE ba.book_id = b.book_id ORDER BY a.name LIMIT 1) AS author_name,
         (SELECT cat.name FROM "categories" cat JOIN "book_categories" bc ON bc.category_id = cat.category_id
           WHERE bc.book_id = b.book_id ORDER BY cat.name LIMIT 1) AS category_name
       ${HISTORY} AND ($3::int IS NULL OR ${YEAR} = $3)
       ORDER BY l.returned_at DESC`,
      [userId, timeZone, year ?? null],
    );
    return rows.map((r: any) => ({
      loanId: r.loan_id,
      bookId: r.book_id,
      title: r.title,
      authorName: r.author_name ?? null,
      categoryName: r.category_name ?? null,
      coverUrl: r.cover_url || undefined,
      libraryName: r.library_name,
      checkedOutAt: new Date(r.checked_out_at).toISOString(),
      returnedAt: new Date(r.returned_at).toISOString(),
    }));
  }
}
