import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  BookLookupResult,
  CatalogImportResponse,
  CatalogImportRowResult,
  CoverRefreshResponse,
} from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AuditService } from '../audit/audit.service';
import { BookLookupService, normalizeIsbn } from './book-lookup.service';
import { NotificationsService } from '../notifications/notifications.service';
import { receiveSuggestions } from '../suggestions/receive-suggestions';
import { CatalogImportDto, CatalogImportRowDto } from './dto/catalog.dto';

/** Open Library calls in flight at once, so a big import doesn't hammer it. */
const LOOKUP_CONCURRENCY = 6;
/** Covers looked up per "find covers" click (each can take a second or two); the rest wait for the next click. */
const COVER_BATCH = 20;
/** New books whose covers an import looks up in the background; any more are left for "find covers". */
const IMPORT_COVER_LIMIT = 100;
/** Marks a book whose cover was looked for and not found, so it isn't retried on every click. */
const NO_COVER = '';

/** SQL that reduces a stored ISBN to digits and X, matching normalizeIsbn. */
const ISBN_KEY_SQL = `UPPER(REGEXP_REPLACE(COALESCE(e."isbn", ''), '[^0-9Xx]', '', 'g'))`;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

@Injectable()
export class CatalogImportService {
  private readonly logger = new Logger(CatalogImportService.name);

  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly bookLookup: BookLookupService,
    private readonly auditService: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  /** Open Library details for each ISBN, flagging those already in the catalog. */
  async lookupIsbns(organizationId: string, isbns: string[]): Promise<BookLookupResult[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const keys = [...new Set(isbns.map((i) => normalizeIsbn(i)).filter((k): k is string => !!k))];
    const existing = new Map<string, string>();
    if (keys.length) {
      const rows = await tenantDs.query(
        `SELECT ${ISBN_KEY_SQL} AS "key", e."book_id" FROM "book_editions" e WHERE ${ISBN_KEY_SQL} = ANY($1)`,
        [keys],
      );
      for (const r of rows) existing.set(r.key, r.book_id);
    }
    return mapLimit(isbns, LOOKUP_CONCURRENCY, async (isbn) => {
      const key = normalizeIsbn(isbn);
      if (!key) return { isbn, found: false, authors: [] };
      const result = await this.bookLookup.lookupIsbn(isbn);
      return { ...result, existingBookId: existing.get(key) };
    });
  }

  /**
   * Adds books and copies. Each row is its own transaction, so one bad row is reported
   * and the others still go in. A row whose ISBN is already in the catalog only adds copies.
   */
  async importBooks(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    dto: CatalogImportDto,
  ): Promise<CatalogImportResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const shelves: { location_id: string; code: string }[] = await tenantDs.query(
      `SELECT "location_id", "code" FROM "locations"
       WHERE "library_id" = $1 AND "location_type" = 'SHELF' ORDER BY "code"`,
      [libraryId],
    );
    const shelfByCode = new Map(shelves.map((s) => [s.code.toUpperCase(), s.location_id]));

    const results: CatalogImportRowResult[] = [];
    const newBooks: { bookId: string; isbn?: string; title: string; author?: string }[] = [];

    for (const [index, row] of dto.rows.entries()) {
      const base = { row: index + 1, title: row.title?.trim() || row.isbn || `Row ${index + 1}`, barcodes: [] as string[] };
      const problem = this.validateRow(row, shelves.length > 0, shelfByCode);
      if (problem) {
        results.push({ ...base, status: 'error', message: problem });
        continue;
      }
      const shelfId = row.shelfCode ? shelfByCode.get(row.shelfCode.trim().toUpperCase())! : shelves[0].location_id;
      try {
        const outcome = await tenantDs.transaction(async (em) => {
          const saved = await this.importRow(em, libraryId, row, shelfId);
          await receiveSuggestions(em, this.notificationsService, organizationId, {
            libraryId,
            bookId: saved.bookId,
            isbn: normalizeIsbn(row.isbn),
            suggestionId: row.suggestionId,
          });
          return saved;
        });
        results.push({ ...base, ...outcome });
        if (outcome.status === 'created' && !row.coverUrl) {
          newBooks.push({ bookId: outcome.bookId, isbn: row.isbn, title: row.title.trim(), author: row.authors[0] });
        }
      } catch (err: any) {
        this.logger.warn(`Import row ${index + 1} failed: ${err?.message}`);
        results.push({ ...base, status: 'error', message: 'This row could not be saved. Check its values and try again.' });
      }
    }

    if (dto.findCovers !== false && newBooks.length) {
      // In the background: the books are saved, and waiting on Open Library would only slow the reply.
      const fill = (db: DataSource) => this.fillCovers(db, newBooks.slice(0, IMPORT_COVER_LIMIT));
      void this.tenantConnectionService.withTenant(organizationId, fill).catch((err) =>
        this.logger.warn(`Cover lookup after import failed: ${err?.message}`),
      );
    }

    const summary: CatalogImportResponse = {
      created: results.filter((r) => r.status === 'created').length,
      copiesAdded: results.reduce((n, r) => n + r.barcodes.length, 0),
      failed: results.filter((r) => r.status === 'error').length,
      results,
    };
    if (summary.copiesAdded > 0) {
      await this.auditService.log(organizationId, {
        libraryId,
        actorUserId,
        action: 'IMPORT_CATALOG',
        entityType: 'LIBRARY',
        entityId: libraryId,
        newValue: { rows: dto.rows.length, created: summary.created, copiesAdded: summary.copiesAdded, failed: summary.failed },
      });
    }
    return summary;
  }

  /** Looks for covers of up to COVER_BATCH of this library's books that have none yet. */
  async refreshCovers(organizationId: string, libraryId: string): Promise<CoverRefreshResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const missing = await tenantDs.query(
      `SELECT b."book_id", b."title",
         (SELECT e."isbn" FROM "book_editions" e WHERE e."book_id" = b."book_id" AND e."isbn" IS NOT NULL LIMIT 1) AS "isbn",
         (SELECT a."name" FROM "authors" a JOIN "book_authors" ba ON ba."author_id" = a."author_id"
           WHERE ba."book_id" = b."book_id" LIMIT 1) AS "author",
         COUNT(*) OVER () AS "total"
       FROM "books" b
       WHERE b."cover_url" IS NULL AND EXISTS (
         SELECT 1 FROM "book_copies" c JOIN "book_editions" e ON e."edition_id" = c."edition_id"
         WHERE e."book_id" = b."book_id" AND c."library_id" = $1)
       ORDER BY b."created_at" DESC
       LIMIT $2`,
      [libraryId, COVER_BATCH],
    );
    const total = Number(missing[0]?.total || 0);
    const found = await this.fillCovers(
      tenantDs,
      missing.map((m: any) => ({ bookId: m.book_id, isbn: m.isbn || undefined, title: m.title, author: m.author || undefined })),
    );
    return { checked: missing.length, found, remaining: Math.max(0, total - missing.length) };
  }

  private validateRow(row: CatalogImportRowDto, hasShelves: boolean, shelfByCode: Map<string, string>): string | null {
    if (!hasShelves) return 'This library has no shelves yet. Add racks and shelves on the floor plan first.';
    if (!row.title?.trim()) return 'A title is needed.';
    if (row.isbn?.trim() && !normalizeIsbn(row.isbn)) return `"${row.isbn}" is not a valid ISBN (10 or 13 digits).`;
    if (row.shelfCode?.trim() && !shelfByCode.has(row.shelfCode.trim().toUpperCase())) {
      return `There is no shelf "${row.shelfCode}" in this library.`;
    }
    return null;
  }

  private async importRow(
    em: EntityManager,
    libraryId: string,
    row: CatalogImportRowDto,
    shelfId: string,
  ): Promise<{ status: 'created' | 'copies_added'; bookId: string; barcodes: string[] }> {
    const isbnKey = normalizeIsbn(row.isbn);
    if (isbnKey) {
      const [edition] = await em.query(
        `SELECT e."edition_id", e."book_id" FROM "book_editions" e WHERE ${ISBN_KEY_SQL} = $1 LIMIT 1`,
        [isbnKey],
      );
      if (edition) {
        const barcodes = await this.addCopies(em, libraryId, edition.edition_id, shelfId, row.copies);
        return { status: 'copies_added', bookId: edition.book_id, barcodes };
      }
    }

    const [book] = await em.query(
      `INSERT INTO "books" ("title", "synopsis", "cover_url", "status") VALUES ($1, $2, $3, 'ACTIVE') RETURNING "book_id"`,
      [row.title.trim(), row.synopsis?.trim() || null, row.coverUrl || null],
    );
    const bookId: string = book.book_id;

    const authors = [...new Set(row.authors.map((a) => a.trim()).filter(Boolean))];
    for (const name of authors.length ? authors : ['Unknown Author']) {
      const authorId = await this.findOrCreate(em, 'authors', 'author_id', name);
      await em.query(`INSERT INTO "book_authors" ("book_id", "author_id") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [bookId, authorId]);
    }
    if (row.category?.trim()) {
      const categoryId = await this.findOrCreate(em, 'categories', 'category_id', row.category.trim());
      await em.query(`INSERT INTO "book_categories" ("book_id", "category_id") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [bookId, categoryId]);
    }
    const publisherId = await this.findOrCreate(em, 'publishers', 'publisher_id', row.publisher?.trim() || 'Unknown Publisher');

    const [edition] = await em.query(
      `INSERT INTO "book_editions" ("book_id", "publisher_id", "isbn", "format", "language", "publication_date", "replacement_cost")
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING "edition_id"`,
      [
        bookId,
        publisherId,
        row.isbn?.trim() || null,
        row.format?.trim() || 'Paperback',
        row.language?.trim() || 'English',
        row.publicationYear ? `${row.publicationYear}-01-01` : null,
        (row.replacementCost ?? 500).toFixed(2),
      ],
    );
    const barcodes = await this.addCopies(em, libraryId, edition.edition_id, shelfId, row.copies);
    return { status: 'created', bookId, barcodes };
  }

  /** Name match ignoring case; creates the row when there is none. Names are unique for publishers and categories. */
  private async findOrCreate(em: EntityManager, table: 'authors' | 'publishers' | 'categories', idCol: string, name: string) {
    const [found] = await em.query(`SELECT "${idCol}" AS id FROM "${table}" WHERE LOWER("name") = LOWER($1) LIMIT 1`, [name]);
    if (found) return found.id as string;
    const conflict = table === 'authors' ? '' : `ON CONFLICT ("name") DO UPDATE SET "name" = EXCLUDED."name"`;
    const [created] = await em.query(`INSERT INTO "${table}" ("name") VALUES ($1) ${conflict} RETURNING "${idCol}" AS id`, [name]);
    return created.id as string;
  }

  /** Next CP-xxxxx barcodes for this library. The lock keeps two imports from taking the same numbers. */
  private async addCopies(em: EntityManager, libraryId: string, editionId: string, shelfId: string, count: number) {
    await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`copy-barcodes:${libraryId}`]);
    const [{ max }] = await em.query(
      `SELECT COALESCE(MAX(SUBSTRING("barcode" FROM 4)::int), 0) AS max
       FROM "book_copies" WHERE "library_id" = $1 AND "barcode" ~ '^CP-[0-9]{1,9}$'`,
      [libraryId],
    );
    const barcodes = Array.from({ length: count }, (_, i) => `CP-${String(Number(max) + i + 1).padStart(5, '0')}`);
    for (const barcode of barcodes) {
      await em.query(
        `INSERT INTO "book_copies" ("library_id", "edition_id", "barcode", "status", "condition", "home_location_id", "current_location_id")
         VALUES ($1, $2, $3, 'AVAILABLE', 'NEW', $4, $4)`,
        [libraryId, editionId, barcode, shelfId],
      );
    }
    return barcodes;
  }

  private async fillCovers(
    tenantDs: DataSource,
    books: { bookId: string; isbn?: string; title: string; author?: string }[],
  ): Promise<number> {
    if (!this.bookLookup.enabled || books.length === 0) return 0;
    const covers = await mapLimit(books, LOOKUP_CONCURRENCY, (b) => this.bookLookup.findCover(b.isbn, b.title, b.author));
    let found = 0;
    for (const [i, b] of books.entries()) {
      const cover = covers[i];
      if (cover === undefined) continue; // couldn't ask: try again next time
      if (cover) found++;
      await tenantDs.query(`UPDATE "books" SET "cover_url" = $1 WHERE "book_id" = $2 AND "cover_url" IS NULL`, [
        cover || NO_COVER,
        b.bookId,
      ]);
    }
    return found;
  }
}
