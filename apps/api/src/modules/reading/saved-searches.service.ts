import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SavedSearchCriteria, SavedSearchDto, SavedSearchesResponse } from '@library/contracts';
import { inQuietHours, validTimeZone } from '../circulation/loan-reminders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

export const MAX_SAVED_SEARCHES = 10;
/** Titles named in one alert; the rest are counted. */
const TITLES_LISTED = 5;
/** Leaves the last few minutes for the next run, so a book import that is still being saved isn't missed. */
const SETTLE_MS = 5 * 60_000;

interface Match extends SavedSearchCriteria {
  user_id: string;
  search_id: string;
  book_id: string;
  title: string;
}

/** Searches a reader keeps, with one alert a day about new books that match any of them. */
@Injectable()
export class SavedSearchesService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async list(organizationId: string, libraryId: string, userId: string): Promise<SavedSearchesResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [rows, genres] = await Promise.all([
      tenantDs.query(
        `SELECT * FROM "saved_searches" WHERE "library_id" = $1 AND "user_id" = $2 ORDER BY "created_at" DESC`,
        [libraryId, userId],
      ),
      tenantDs.query(
        `SELECT DISTINCT cat."name" FROM "categories" cat
         JOIN "book_categories" bc ON bc."category_id" = cat."category_id" ORDER BY cat."name"`,
      ),
    ]);
    return { items: rows.map(toDto), limit: MAX_SAVED_SEARCHES, genres: genres.map((g: any) => g.name) };
  }

  async create(
    organizationId: string,
    libraryId: string,
    userId: string,
    input: Partial<SavedSearchCriteria>,
  ): Promise<SavedSearchDto> {
    const criteria = [input.keywords, input.author, input.genre].map((value) => value?.trim() || null);
    if (criteria.every((value) => value === null)) {
      throw new BadRequestException('Enter keywords, an author or a genre to save.');
    }
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      // One at a time per reader, so two quick saves can't both take the last place.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`saved-searches:${libraryId}:${userId}`]);
      const [{ saved }] = await manager.query(
        `SELECT COUNT(*)::int AS saved FROM "saved_searches" WHERE "library_id" = $1 AND "user_id" = $2`,
        [libraryId, userId],
      );
      if (saved >= MAX_SAVED_SEARCHES) {
        throw new BadRequestException(`You can save ${MAX_SAVED_SEARCHES} searches. Remove one to add another.`);
      }
      const [row] = await manager.query(
        `INSERT INTO "saved_searches" ("library_id", "user_id", "keywords", "author", "genre")
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *`,
        [libraryId, userId, ...criteria],
      );
      if (!row) throw new ConflictException('You have already saved this search.');
      return toDto(row);
    });
  }

  /** Turning alerts back on starts from now, not from everything added in between. */
  async setAlerts(
    organizationId: string,
    libraryId: string,
    userId: string,
    searchId: string,
    alertsOn: boolean,
  ): Promise<SavedSearchDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [rows] = await tenantDs.query(
      `UPDATE "saved_searches"
       SET "checked_until" = CASE WHEN $4 AND NOT "alerts_on" THEN NOW() ELSE "checked_until" END, "alerts_on" = $4
       WHERE "search_id" = $1 AND "library_id" = $2 AND "user_id" = $3 RETURNING *`,
      [searchId, libraryId, userId, alertsOn],
    );
    if (!rows[0]) throw new NotFoundException('That saved search no longer exists.');
    return toDto(rows[0]);
  }

  async remove(organizationId: string, libraryId: string, userId: string, searchId: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(
      `DELETE FROM "saved_searches" WHERE "search_id" = $1 AND "library_id" = $2 AND "user_id" = $3`,
      [searchId, libraryId, userId],
    );
  }

  /**
   * Once per library day, tells each reader about books whose first copy reached
   * this library since their searches were last checked. Matches the way the catalog
   * search does (part of a title, author or ISBN, ignoring case).
   */
  async sendNewBookAlerts(
    organizationId: string,
    libraryId: string,
    { now = new Date() }: { now?: Date } = {},
  ): Promise<{ alertsSent: number; quietHours: boolean }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [library] = await tenantDs.query(`SELECT "timezone" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    const timeZone = validTimeZone(library?.timezone);
    if (inQuietHours(now, timeZone)) return { alertsSent: 0, quietHours: true };
    const until = new Date(now.getTime() - SETTLE_MS);

    return tenantDs.transaction(async (manager) => {
      const due: { search_id: string }[] = await manager.query(
        `SELECT "search_id" FROM "saved_searches"
         WHERE "library_id" = $1 AND "alerts_on"
           AND ("checked_until" AT TIME ZONE $2)::date < ($3::timestamptz AT TIME ZONE $2)::date
         FOR UPDATE`,
        [libraryId, timeZone, until],
      );
      if (due.length === 0) return { alertsSent: 0, quietHours: false };
      const ids = due.map((s) => s.search_id);

      const matches: Match[] = await manager.query(
        `WITH arrived AS (
           SELECT e.book_id, MIN(c.created_at) AS at
           FROM "book_copies" c JOIN "book_editions" e ON e.edition_id = c.edition_id
           WHERE c.library_id = $1
           GROUP BY e.book_id
           HAVING MIN(c.created_at) <= $3 AND MIN(c.created_at) > (
             SELECT MIN("checked_until") FROM "saved_searches" WHERE "search_id" = ANY($2)
           )
         )
         SELECT s.user_id, s.search_id, s.keywords, s.author, s.genre, b.book_id, b.title
         FROM "saved_searches" s
         JOIN arrived ON arrived.at > s.checked_until
         JOIN "books" b ON b.book_id = arrived.book_id AND b.status = 'ACTIVE'
         WHERE s.search_id = ANY($2)
           AND (s.genre IS NULL OR EXISTS (
             SELECT 1 FROM "book_categories" bc JOIN "categories" cat ON cat.category_id = bc.category_id
             WHERE bc.book_id = b.book_id AND LOWER(cat.name) = LOWER(s.genre)))
           AND (s.author IS NULL OR EXISTS (
             SELECT 1 FROM "book_authors" ba JOIN "authors" a ON a.author_id = ba.author_id
             WHERE ba.book_id = b.book_id AND POSITION(LOWER(s.author) IN LOWER(a.name)) > 0))
           AND (s.keywords IS NULL
             OR POSITION(LOWER(s.keywords) IN LOWER(b.title)) > 0
             OR EXISTS (
               SELECT 1 FROM "book_authors" ba JOIN "authors" a ON a.author_id = ba.author_id
               WHERE ba.book_id = b.book_id AND POSITION(LOWER(s.keywords) IN LOWER(a.name)) > 0)
             OR EXISTS (
               SELECT 1 FROM "book_editions" e
               WHERE e.book_id = b.book_id AND POSITION(LOWER(s.keywords) IN LOWER(e.isbn)) > 0))
           AND NOT EXISTS (
             SELECT 1 FROM "library_memberships" m
             WHERE m.library_id = s.library_id AND m.user_id = s.user_id AND m.status <> 'ACTIVE')
         ORDER BY arrived.at DESC, b.title`,
        [libraryId, ids, until],
      );
      await manager.query(`UPDATE "saved_searches" SET "checked_until" = $2 WHERE "search_id" = ANY($1)`, [ids, until]);

      const byReader = new Map<string, Match[]>();
      for (const match of matches) byReader.set(match.user_id, [...(byReader.get(match.user_id) ?? []), match]);
      for (const [userId, found] of byReader) {
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId,
            libraryId,
            eventType: 'SAVED_SEARCH_MATCH',
            dedupeKey: `saved-search:${libraryId}:${userId}:${until.getTime()}`,
            ...newBooksMessage(found),
          },
          manager,
        );
      }
      return { alertsSent: byReader.size, quietHours: false };
    });
  }
}

/** One message about everything that matched, however many searches found it. */
export function newBooksMessage(found: Pick<Match, 'search_id' | 'book_id' | 'title' | keyof SavedSearchCriteria>[]) {
  const books = new Map(found.map((m) => [m.book_id, m.title]));
  const titles = [...books.values()];
  const { keywords, author, genre } = found[0];
  if (books.size === 1) {
    return {
      title: `New in the library: ${titles[0]}`.slice(0, 255),
      body: `"${titles[0]}" matches a search you saved.`,
      payload: { bookId: found[0].book_id },
    };
  }
  const more = titles.length - TITLES_LISTED;
  const listed = titles.slice(0, TITLES_LISTED).map((t) => `"${t}"`).join(', ');
  const oneSearch = new Set(found.map((m) => m.search_id)).size === 1;
  return {
    title: `${titles.length} new books match your saved searches`,
    body: `${listed}${more > 0 ? ` and ${more} more` : ''}.`,
    payload: oneSearch ? { search: { keywords, author, genre } } : {},
  };
}

function toDto(r: any): SavedSearchDto {
  return {
    searchId: r.search_id,
    keywords: r.keywords,
    author: r.author,
    genre: r.genre,
    alertsOn: r.alerts_on,
    createdAt: new Date(r.created_at).toISOString(),
  };
}
