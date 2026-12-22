import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookLookupResult } from '@library/contracts';

const OPEN_LIBRARY = 'https://openlibrary.org';
const COVERS = 'https://covers.openlibrary.org';
const TIMEOUT_MS = 6000;

/** Digits (and a final X for ISBN-10) only, so "978-0-14-118776-1" and "9780141187761" match. */
export function normalizeIsbn(raw: string | undefined | null): string | undefined {
  const value = (raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return value.length === 10 || value.length === 13 ? value : undefined;
}

/**
 * Looks up book details and covers on Open Library (openlibrary.org).
 *
 * Only ISBNs, titles and author names leave the server. Every call has a short timeout and
 * never throws: a lookup that fails or finds nothing returns `found: false` / `undefined`,
 * so imports and cover refreshes carry on without it. BOOK_LOOKUP_ENABLED=false turns it off.
 */
@Injectable()
export class BookLookupService {
  private readonly logger = new Logger(BookLookupService.name);

  constructor(private readonly configService: ConfigService) {}

  get enabled(): boolean {
    return this.configService.get<string>('BOOK_LOOKUP_ENABLED') !== 'false';
  }

  /** Details for one ISBN. */
  async lookupIsbn(isbn: string): Promise<BookLookupResult> {
    const key = normalizeIsbn(isbn);
    const empty: BookLookupResult = { isbn, found: false, authors: [] };
    if (!key || !this.enabled) return empty;

    const data = await this.getJson<Record<string, any>>(
      `${OPEN_LIBRARY}/api/books?bibkeys=ISBN:${key}&format=json&jscmd=data`,
    );
    const book = data?.[`ISBN:${key}`];
    if (!book?.title) return empty;

    const year = String(book.publish_date || '').match(/\d{4}/)?.[0];
    const notes = typeof book.notes === 'string' ? book.notes : book.notes?.value;
    const excerpt = book.excerpts?.[0]?.text;
    return {
      isbn,
      found: true,
      title: book.title,
      subtitle: book.subtitle || undefined,
      authors: (book.authors || []).map((a: any) => a?.name).filter(Boolean),
      publisher: book.publishers?.[0]?.name || undefined,
      publicationYear: year ? Number(year) : undefined,
      pages: Number.isInteger(book.number_of_pages) && book.number_of_pages > 0 && book.number_of_pages <= 20000 ? book.number_of_pages : undefined,
      synopsis: this.trimText(notes || excerpt),
      coverUrl: book.cover?.medium || book.cover?.large || undefined,
    };
  }

  /**
   * A cover for an existing book: by ISBN first, then by title and author.
   * Returns null when Open Library has none, and undefined when it couldn't be asked
   * (lookups off, timeout, outage), so callers only record a miss they're sure of.
   */
  async findCover(isbn: string | undefined, title: string, author?: string): Promise<string | null | undefined> {
    if (!this.enabled) return undefined;
    const key = normalizeIsbn(isbn);
    if (key) {
      const byIsbn = await this.lookupIsbn(key);
      if (byIsbn.coverUrl) return byIsbn.coverUrl;
    }
    const q = new URLSearchParams({ title, limit: '1', fields: 'cover_i' });
    if (author) q.set('author', author);
    const search = await this.getJson<{ docs?: { cover_i?: number }[] }>(`${OPEN_LIBRARY}/search.json?${q}`);
    if (search === undefined) return undefined;
    const coverId = search.docs?.[0]?.cover_i;
    return coverId ? `${COVERS}/b/id/${coverId}-M.jpg` : null;
  }

  private trimText(text: unknown): string | undefined {
    if (typeof text !== 'string' || !text.trim()) return undefined;
    const clean = text.trim();
    return clean.length > 2000 ? `${clean.slice(0, 1997)}...` : clean;
  }

  private async getJson<T>(url: string): Promise<T | undefined> {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json', 'User-Agent': 'LibraryPlatform/0.1 (catalog lookup)' },
      });
      if (!res.ok) {
        this.logger.warn(`Open Library answered ${res.status} for ${new URL(url).pathname}`);
        return undefined;
      }
      return (await res.json()) as T;
    } catch (err: any) {
      this.logger.warn(`Open Library lookup failed: ${err?.name === 'TimeoutError' ? 'timed out' : err?.message}`);
      return undefined;
    }
  }
}
