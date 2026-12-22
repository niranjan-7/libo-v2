import { BadRequestException, Injectable } from '@nestjs/common';
import { ReportKind } from '@library/contracts';
import { DataSource } from 'typeorm';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { weedingCandidates } from '../copy-care/weeding';
import { CsvValue, toCsv } from './csv';

const WEEDING_YEARS = 2;

/** Upper bound on rows in one file, so a huge library can't tie up the API building one export. */
export const MAX_EXPORT_ROWS = 50_000;

export const REPORT_KINDS: ReportKind[] = ['loans', 'fines', 'inventory', 'members', 'weeding', 'replacements'];

export interface DateRange {
  from?: string;
  to?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Builds spreadsheet (CSV) exports for library staff.
 * Dates and times are written in the library's own time zone, as "YYYY-MM-DD HH:MM".
 */
@Injectable()
export class ReportsService {
  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  async build(organizationId: string, libraryId: string, kind: ReportKind, range: DateRange): Promise<string> {
    return (await this.buildFile(organizationId, libraryId, kind, range)).csv;
  }

  /** The CSV plus today's date in the library's time zone, for the file name. */
  async buildFile(
    organizationId: string,
    libraryId: string,
    kind: ReportKind,
    range: DateRange,
  ): Promise<{ csv: string; today: string }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [lib] = await tenantDs.query(
      `SELECT "timezone", TO_CHAR(NOW() AT TIME ZONE "timezone", 'YYYY-MM-DD') AS "today"
       FROM "libraries" WHERE "library_id" = $1`,
      [libraryId],
    );
    const tz: string = lib?.timezone || 'UTC';
    const today: string = lib?.today || new Date().toISOString().slice(0, 10);
    const { from, to } = this.parseRange(range);
    return { csv: await this.render(tenantDs, libraryId, kind, tz, from, to), today };
  }

  private async render(ds: DataSource, libraryId: string, kind: ReportKind, tz: string, from?: string, to?: string) {
    switch (kind) {
      case 'loans':
        return this.loans(ds, libraryId, tz, from, to);
      case 'fines':
        return this.fines(ds, libraryId, tz, from, to);
      case 'inventory':
        return this.inventory(ds, libraryId, tz);
      case 'members':
        return this.members(ds, libraryId, tz);
      case 'weeding':
        return this.weeding(ds, libraryId);
      case 'replacements':
        return this.replacements(ds, libraryId, tz, from, to);
    }
  }

  /** Inclusive dates (YYYY-MM-DD) in the library's time zone; either end may be left open. */
  private parseRange(range: DateRange): { from?: string; to?: string } {
    for (const value of [range.from, range.to]) {
      if (value !== undefined && (!DATE_ONLY.test(value) || Number.isNaN(Date.parse(value)))) {
        throw new BadRequestException(`"${value}" is not a date. Use YYYY-MM-DD.`);
      }
    }
    if (range.from && range.to && range.from > range.to) {
      throw new BadRequestException('The start date is after the end date.');
    }
    return { from: range.from, to: range.to };
  }

  /** SQL text for a timestamp in the library's zone; $tz is always parameter 2. */
  private ts(column: string) {
    return `TO_CHAR(${column} AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI')`;
  }

  /** Adds a date filter on `column` (in the library's zone) and returns the WHERE fragment. */
  private dateFilter(column: string, params: unknown[], from?: string, to?: string): string {
    const parts: string[] = [];
    if (from) {
      params.push(from);
      parts.push(`(${column} AT TIME ZONE $2)::date >= $${params.length}::date`);
    }
    if (to) {
      params.push(to);
      parts.push(`(${column} AT TIME ZONE $2)::date <= $${params.length}::date`);
    }
    return parts.length ? ` AND ${parts.join(' AND ')}` : '';
  }

  private async loans(ds: DataSource, libraryId: string, tz: string, from?: string, to?: string) {
    const params: unknown[] = [libraryId, tz];
    const rows = await ds.query(
      `SELECT
         b."title", c."barcode", rp."display_name" AS "reader", lm."card_number" AS "card",
         ${this.ts('l."checked_out_at"')} AS "out", ${this.ts('l."due_at"')} AS "due",
         ${this.ts('l."returned_at"')} AS "returned",
         CASE
           WHEN l."status" = 'ACTIVE' AND l."due_at" < NOW() THEN 'OVERDUE'
           ELSE l."status"
         END AS "status",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (COALESCE(l."returned_at", NOW()) - l."due_at")) / 86400))::int AS "daysLate",
         l."extension_count" AS "renewals", l."loan_id"
       FROM "loans" l
       JOIN "book_copies" c ON c."copy_id" = l."copy_id"
       JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "reader_profiles" rp ON rp."user_id" = l."reader_user_id"
       LEFT JOIN "library_memberships" lm ON lm."user_id" = l."reader_user_id" AND lm."library_id" = l."library_id"
       WHERE l."library_id" = $1${this.dateFilter('l."checked_out_at"', params, from, to)}
       ORDER BY l."checked_out_at" DESC
       LIMIT ${MAX_EXPORT_ROWS}`,
      params,
    );
    return toCsv(
      ['Title', 'Barcode', 'Borrower', 'Card number', 'Checked out', 'Due', 'Returned', 'Status', 'Days late', 'Renewals', 'Loan ID'],
      rows.map((r: any): CsvValue[] => [
        r.title, r.barcode, r.reader, r.card, r.out, r.due, r.returned, r.status, r.daysLate, r.renewals, r.loan_id,
      ]),
    );
  }

  private async fines(ds: DataSource, libraryId: string, tz: string, from?: string, to?: string) {
    const params: unknown[] = [libraryId, tz];
    const rows = await ds.query(
      `SELECT
         rp."display_name" AS "reader", lm."card_number" AS "card", f."fine_type" AS "type",
         b."title", c."barcode", f."fine_date"::text AS "fineDate",
         f."amount"::float AS "amount", f."outstanding_amount"::float AS "outstanding", f."status",
         ${this.ts('f."created_at"')} AS "created", f."fine_id"
       FROM "fines" f
       LEFT JOIN "loans" l ON l."loan_id" = f."loan_id"
       LEFT JOIN "book_copies" c ON c."copy_id" = l."copy_id"
       LEFT JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       LEFT JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "reader_profiles" rp ON rp."user_id" = f."reader_user_id"
       LEFT JOIN "library_memberships" lm ON lm."user_id" = f."reader_user_id" AND lm."library_id" = f."library_id"
       WHERE f."library_id" = $1${this.dateFilter('f."created_at"', params, from, to)}
       ORDER BY f."created_at" DESC
       LIMIT ${MAX_EXPORT_ROWS}`,
      params,
    );
    return toCsv(
      ['Borrower', 'Card number', 'Fine type', 'Book', 'Barcode', 'Fine date', 'Amount', 'Outstanding', 'Status', 'Recorded', 'Fine ID'],
      rows.map((r: any): CsvValue[] => [
        r.reader, r.card, r.type, r.title, r.barcode, r.fineDate, r.amount, r.outstanding, r.status, r.created, r.fine_id,
      ]),
    );
  }

  private async inventory(ds: DataSource, libraryId: string, tz: string) {
    const rows = await ds.query(
      `SELECT
         c."barcode", b."title",
         (SELECT STRING_AGG(a."name", '; ' ORDER BY a."name") FROM "authors" a
            JOIN "book_authors" ba ON ba."author_id" = a."author_id" WHERE ba."book_id" = b."book_id") AS "authors",
         (SELECT STRING_AGG(cat."name", '; ' ORDER BY cat."name") FROM "categories" cat
            JOIN "book_categories" bc ON bc."category_id" = cat."category_id" WHERE bc."book_id" = b."book_id") AS "categories",
         e."isbn", e."format", c."status", c."condition", home."code" AS "shelf",
         ${this.ts('ln."due_at"')} AS "due", rp."display_name" AS "borrower",
         e."replacement_cost"::float AS "cost", ${this.ts('c."created_at"')} AS "added"
       FROM "book_copies" c
       JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "locations" home ON home."location_id" = c."home_location_id"
       LEFT JOIN "loans" ln ON ln."copy_id" = c."copy_id" AND ln."status" IN ('ACTIVE', 'OVERDUE')
       LEFT JOIN "reader_profiles" rp ON rp."user_id" = ln."reader_user_id"
       WHERE c."library_id" = $1
       ORDER BY b."title", c."barcode"
       LIMIT ${MAX_EXPORT_ROWS}`,
      [libraryId, tz],
    );
    return toCsv(
      ['Barcode', 'Title', 'Authors', 'Genres', 'ISBN', 'Format', 'Status', 'Condition', 'Home shelf', 'On loan to', 'Due back', 'Replacement cost', 'Added'],
      rows.map((r: any): CsvValue[] => [
        r.barcode, r.title, r.authors, r.categories, r.isbn, r.format, r.status, r.condition, r.shelf, r.borrower, r.due, r.cost, r.added,
      ]),
    );
  }

  private async weeding(ds: DataSource, libraryId: string) {
    const rows = await weedingCandidates(ds, libraryId, WEEDING_YEARS, MAX_EXPORT_ROWS);
    const why = { UNUSED: `Not borrowed for ${WEEDING_YEARS} years`, DAMAGED: 'Damaged', SURPLUS: 'More copies than needed' };
    const day = (at: string | null) => (at ? new Date(at).toISOString().slice(0, 10) : null);
    return toCsv(
      ['Barcode', 'Title', 'Shelf', 'Condition', 'Status', 'Added', 'Last borrowed', 'Loans all time', 'Why'],
      rows.map((r): CsvValue[] => [
        r.barcode, r.bookTitle, r.shelfCode, r.condition, r.status, day(r.addedAt), day(r.lastLoanAt), r.totalLoans,
        r.reasons.map((reason) => why[reason]).join('; '),
      ]),
    );
  }

  private async replacements(ds: DataSource, libraryId: string, tz: string, from?: string, to?: string) {
    const params: unknown[] = [libraryId, tz];
    const rows = await ds.query(
      `SELECT c."barcode", b."title", r."reason", r."status", r."estimated_cost"::float AS "cost", r."notes",
              rp."display_name" AS "by", ${this.ts('r."created_at"')} AS "created", ${this.ts('r."updated_at"')} AS "updated",
              n."barcode" AS "newBarcode", r."cancel_reason" AS "cancelReason"
       FROM "copy_replacements" r
       JOIN "book_copies" c ON c."copy_id" = r."copy_id"
       JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "book_copies" n ON n."copy_id" = r."new_copy_id"
       LEFT JOIN "reader_profiles" rp ON rp."user_id" = r."requested_by_user_id"
       WHERE r."library_id" = $1${this.dateFilter('r."created_at"', params, from, to)}
       ORDER BY r."created_at" DESC
       LIMIT ${MAX_EXPORT_ROWS}`,
      params,
    );
    return toCsv(
      ['Barcode', 'Title', 'Reason', 'Status', 'Estimated cost', 'Notes', 'Requested by', 'Requested', 'Last change', 'New barcode', 'Why cancelled'],
      rows.map((r: any): CsvValue[] => [
        r.barcode, r.title, r.reason, r.status, r.cost, r.notes, r.by, r.created, r.updated, r.newBarcode, r.cancelReason,
      ]),
    );
  }

  private async members(ds: DataSource, libraryId: string, tz: string) {
    const rows = await ds.query(
      `SELECT
         rp."display_name" AS "name", lm."role", lm."status", lm."card_number" AS "card",
         ${this.ts('lm."joined_at"')} AS "joined",
         (SELECT COUNT(*) FROM "loans" l WHERE l."library_id" = $1 AND l."reader_user_id" = lm."user_id"
            AND l."status" IN ('ACTIVE', 'OVERDUE'))::int AS "out",
         (SELECT COUNT(*) FROM "loans" l WHERE l."library_id" = $1 AND l."reader_user_id" = lm."user_id"
            AND (l."status" = 'OVERDUE' OR (l."status" = 'ACTIVE' AND l."due_at" < NOW())))::int AS "overdue",
         (SELECT COUNT(*) FROM "loans" l WHERE l."library_id" = $1 AND l."reader_user_id" = lm."user_id")::int AS "total",
         (SELECT COALESCE(SUM(f."outstanding_amount"), 0) FROM "fines" f WHERE f."library_id" = $1
            AND f."reader_user_id" = lm."user_id" AND f."status" IN ('UNPAID', 'PARTIALLY_PAID'))::float AS "owed",
         (SELECT w."balance_cache" FROM "wallets" w WHERE w."library_id" = $1 AND w."user_id" = lm."user_id")::float AS "wallet",
         lm."user_id"
       FROM "library_memberships" lm
       LEFT JOIN "reader_profiles" rp ON rp."user_id" = lm."user_id"
       WHERE lm."library_id" = $1
       ORDER BY lm."role", rp."display_name"
       LIMIT ${MAX_EXPORT_ROWS}`,
      [libraryId, tz],
    );
    return toCsv(
      ['Name', 'Role', 'Status', 'Card number', 'Joined', 'Books out', 'Overdue', 'Loans all time', 'Fines owed', 'Wallet balance', 'User ID'],
      rows.map((r: any): CsvValue[] => [
        r.name, r.role, r.status, r.card, r.joined, r.out, r.overdue, r.total, r.owed, r.wallet, r.user_id,
      ]),
    );
  }
}
