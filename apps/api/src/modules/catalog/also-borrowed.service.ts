import { Injectable } from '@nestjs/common';
import { AlsoBorrowedBookDto } from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

/** Loans older than this don't count. */
export const LOOKBACK_DAYS = 365;
/**
 * A book is only suggested when at least this many different readers borrowed
 * both it and the book being viewed, so nobody's reading can be worked out
 * from the list.
 */
export const MIN_SHARED_READERS = 3;
export const MAX_SUGGESTIONS = 6;
/** Ranked candidates kept per book; enough to fill 6 after per-viewer filtering. */
const CANDIDATES_KEPT = 30;
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;

interface Candidate {
  bookId: string;
  score: number;
}

/**
 * "Readers also borrowed": for a book, the other books most often borrowed by
 * the same readers in this library over the last year. Books those readers
 * rated highly move up a little, low-rated ones down a little, and so do books
 * more of them have on their want-to-read list. A list alone never adds a book.
 *
 * Only book-level results leave the database query: never who borrowed what.
 * The library-wide ranking is cached for an hour per book; the per-viewer
 * filtering (books they've already borrowed) and availability are always live.
 */
@Injectable()
export class AlsoBorrowedService {
  private readonly cache = new Map<string, { expiresAt: number; candidates: Candidate[] }>();

  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  async getAlsoBorrowed(
    organizationId: string,
    libraryId: string,
    bookId: string,
    viewerUserId: string,
  ): Promise<AlsoBorrowedBookDto[]> {
    const candidates = await this.rankedCandidates(organizationId, libraryId, bookId);
    if (candidates.length === 0) return [];

    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(
      `SELECT b.book_id, b.title, b.cover_url,
         (SELECT a.name FROM "authors" a JOIN "book_authors" ba ON ba.author_id = a.author_id
           WHERE ba.book_id = b.book_id ORDER BY a.name LIMIT 1) AS author_name,
         (SELECT cat.name FROM "categories" cat JOIN "book_categories" bc ON bc.category_id = cat.category_id
           WHERE bc.book_id = b.book_id ORDER BY cat.name LIMIT 1) AS category_name,
         COUNT(*) FILTER (WHERE c.status = 'AVAILABLE' AND NOT c.reference_only)::int AS available_copies,
         COUNT(*) FILTER (WHERE c.status <> 'WITHDRAWN')::int AS total_copies
       FROM "books" b
       JOIN "book_editions" e ON e.book_id = b.book_id
       JOIN "book_copies" c ON c.edition_id = e.edition_id AND c.library_id = $1
       WHERE b.book_id = ANY($2) AND b.status = 'ACTIVE'
         AND NOT EXISTS (
           SELECT 1 FROM "loans" l
           JOIN "book_copies" c2 ON c2.copy_id = l.copy_id
           JOIN "book_editions" e2 ON e2.edition_id = c2.edition_id
           WHERE l.library_id = $1 AND l.reader_user_id = $3 AND e2.book_id = b.book_id
         )
       GROUP BY b.book_id
       HAVING COUNT(*) FILTER (WHERE c.status <> 'WITHDRAWN') > 0`,
      [libraryId, candidates.map((c) => c.bookId), viewerUserId],
    );

    const byId = new Map<string, any>(rows.map((r: any) => [r.book_id, r]));
    return candidates
      .map((c) => byId.get(c.bookId))
      .filter(Boolean)
      .slice(0, MAX_SUGGESTIONS)
      .map((r) => ({
        bookId: r.book_id,
        title: r.title,
        authorName: r.author_name ?? null,
        categoryName: r.category_name ?? null,
        coverUrl: r.cover_url || undefined,
        availableCopies: r.available_copies,
        totalCopies: r.total_copies,
      }));
  }

  /** Forgets cached rankings, e.g. in tests. */
  clearCache(): void {
    this.cache.clear();
  }

  private async rankedCandidates(organizationId: string, libraryId: string, bookId: string): Promise<Candidate[]> {
    const key = `${organizationId}:${libraryId}:${bookId}`;
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > now) return hit.candidates;

    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows: Array<{ book_id: string; readers: number; wanting: number; avg_rating: number | null }> = await tenantDs.query(
      `WITH recent AS (
         SELECT DISTINCT l.reader_user_id, e.book_id
         FROM "loans" l
         JOIN "book_copies" c ON c.copy_id = l.copy_id
         JOIN "book_editions" e ON e.edition_id = c.edition_id
         WHERE l.library_id = $1 AND l.checked_out_at >= NOW() - make_interval(days => $3)
       ),
       borrowers AS (
         SELECT reader_user_id FROM recent WHERE book_id = $2
       ),
       shared AS (
         SELECT r.book_id, COUNT(*)::int AS readers
         FROM recent r
         JOIN borrowers b ON b.reader_user_id = r.reader_user_id
         WHERE r.book_id <> $2
         GROUP BY r.book_id
         HAVING COUNT(*) >= $4
       ),
       rated AS (
         SELECT rv.book_id, AVG(rv.rating)::float AS avg_rating
         FROM "reviews" rv
         JOIN borrowers b ON b.reader_user_id = rv.user_id
         WHERE rv.status = 'PUBLISHED'
         GROUP BY rv.book_id
       )
       SELECT s.book_id, s.readers, rated.avg_rating,
         (SELECT COUNT(*)::int FROM "wishlist_items" w
          JOIN borrowers b ON b.reader_user_id = w.user_id
          WHERE w.library_id = $1 AND w.book_id = s.book_id) AS wanting
       FROM shared s
       LEFT JOIN rated ON rated.book_id = s.book_id`,
      [libraryId, bookId, LOOKBACK_DAYS, MIN_SHARED_READERS],
    );

    const candidates = rows
      .map((r) => ({ bookId: r.book_id, score: score(r.readers, r.avg_rating, r.wanting) }))
      .sort((a, b) => b.score - a.score || a.bookId.localeCompare(b.bookId))
      .slice(0, CANDIDATES_KEPT);

    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      // Drop the oldest entry (Map keeps insertion order).
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { expiresAt: now + CACHE_TTL_MS, candidates });
    return candidates;
  }
}

/**
 * Shared readers, nudged by how those readers rated the book: 5 stars is worth
 * 20% more, 1 star 20% less, no ratings leaves it as is. One of them wanting to
 * read it counts for half a reader.
 */
export function score(sharedReaders: number, averageRating: number | null, wanting = 0): number {
  const readers = sharedReaders + wanting / 2;
  if (averageRating == null) return readers;
  return readers * (1 + 0.1 * (averageRating - 3));
}
