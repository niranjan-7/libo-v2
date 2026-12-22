import { Injectable } from '@nestjs/common';
import { CatalogFacetsDto, CatalogSuggestionDto, ShelfPageDto } from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { shelfPage } from './shelf-page';

const PER_KIND = { books: 5, authors: 3, genres: 2 };
/** Escapes what LIKE would read as a wildcard. */
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/** What to filter the catalog by, and suggestions while someone types. */
@Injectable()
export class CatalogDiscoveryService {
  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  /** Only what this organization's books really have, the most common first. */
  async facets(organizationId: string): Promise<CatalogFacetsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const ofEditions = (column: 'language' | 'format') =>
      db.query(
        `SELECT e."${column}" AS "name" FROM "book_editions" e JOIN "books" b USING ("book_id") WHERE b."status" = 'ACTIVE' AND e."${column}" <> ''
         GROUP BY e."${column}" ORDER BY COUNT(DISTINCT e."book_id") DESC, e."${column}" LIMIT 60`,
      );
    const [genres, languages, formats, [years]] = await Promise.all([
      db.query(
        `SELECT c."name" FROM "categories" c JOIN "book_categories" bc USING ("category_id") JOIN "books" b USING ("book_id")
         WHERE b."status" = 'ACTIVE' GROUP BY c."name" ORDER BY COUNT(*) DESC, c."name" LIMIT 200`,
      ),
      ofEditions('language'),
      ofEditions('format'),
      db.query(
        `SELECT EXTRACT(YEAR FROM MIN("publication_date"))::int AS "from", EXTRACT(YEAR FROM MAX("publication_date"))::int AS "to" FROM "book_editions"`,
      ),
    ]);
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    return { genres: names(genres), languages: names(languages), formats: names(formats), years: years.from === null ? null : years };
  }

  async shelf(organizationId: string, libraryId: string, shelfId: string): Promise<ShelfPageDto> {
    return shelfPage(await this.tenantConnectionService.getTenantConnection(organizationId), libraryId, shelfId);
  }

  /** Titles, authors and genres with a word that starts like this; those that start with it come first. */
  async suggest(organizationId: string, libraryId: string, typed: string): Promise<CatalogSuggestionDto[]> {
    const text = typed.trim();
    if (text.length < 2) return [];
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [{ key }] = await db.query(`SELECT LOWER(unaccent($1)) AS "key"`, [text]);
    const params = [`${literal(key)}%`, `% ${literal(key)}%`];
    const starts = (value: string) => `(${value} LIKE $1 OR ${value} LIKE $2)`;
    const [books, authors, genres] = await Promise.all([
      db.query(
        // A book that was catalogued twice is suggested once: the one this library has.
        `SELECT "bookId", "text", "detail" FROM (
           SELECT DISTINCT ON (x."text", x."detail") x.* FROM (
             SELECT b."book_id" AS "bookId", b."title" AS "text", s."title_key" AS "key",
                    (SELECT string_agg(a."name", ', ' ORDER BY a."name") FROM "book_authors" ba JOIN "authors" a USING ("author_id") WHERE ba."book_id" = b."book_id") AS "detail",
                    EXISTS (SELECT 1 FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") WHERE e."book_id" = b."book_id" AND c."library_id" = $3) AS "here"
             FROM "book_search" s JOIN "books" b USING ("book_id")
             WHERE b."status" = 'ACTIVE' AND ${starts('s."title_key"')}
             ORDER BY s."title_key" LIKE $1 DESC, LENGTH(s."title_key") LIMIT 50) x
           ORDER BY x."text", x."detail", x."here" DESC, x."bookId") y
         ORDER BY "key" LIKE $1 DESC, "here" DESC, LENGTH("key"), "key" LIMIT ${PER_KIND.books}`,
        [...params, libraryId],
      ),
      db.query(
        `SELECT DISTINCT a."name" AS "text", LOWER(unaccent(a."name")) LIKE $1 AS "first" FROM "authors" a
         WHERE ${starts('LOWER(unaccent(a."name"))')}
           AND EXISTS (SELECT 1 FROM "book_authors" ba JOIN "books" b USING ("book_id") WHERE ba."author_id" = a."author_id" AND b."status" = 'ACTIVE')
         ORDER BY "first" DESC, a."name" LIMIT ${PER_KIND.authors}`,
        params,
      ),
      db.query(
        `SELECT c."name" AS "text" FROM "categories" c WHERE ${starts('LOWER(unaccent(c."name"))')}
           AND EXISTS (SELECT 1 FROM "book_categories" bc JOIN "books" b USING ("book_id") WHERE bc."category_id" = c."category_id" AND b."status" = 'ACTIVE')
         ORDER BY c."name" LIMIT ${PER_KIND.genres}`,
        params,
      ),
    ]);
    return [
      ...books.map((b: object) => ({ kind: 'BOOK', ...b })),
      ...authors.map((a: { text: string }) => ({ kind: 'AUTHOR', text: a.text })),
      ...genres.map((g: { text: string }) => ({ kind: 'GENRE', text: g.text })),
    ];
  }
}
