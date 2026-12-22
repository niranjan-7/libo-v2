import { BookLookupResult, CatalogImportRow, PurchaseSuggestionDto } from '@library/contracts';
import { parseCsv, toCsv } from '../../lib/csv';

/** One row in the import preview: what will be sent, plus notes for the person checking it. */
export interface DraftRow extends CatalogImportRow {
  key: string;
  /** Shown in amber: still importable, but worth a look. */
  note?: string;
  /** Blocks this row until fixed. */
  issue?: string;
}

export const MAX_IMPORT_ROWS = 500;
export const MAX_COPIES = 50;

/** Spreadsheet columns, in template order. Header names match case-insensitively; aliases are accepted. */
const COLUMNS: { field: keyof CatalogImportRow; header: string; aliases: string[] }[] = [
  { field: 'isbn', header: 'ISBN', aliases: ['isbn13', 'isbn 13', 'isbn10'] },
  { field: 'title', header: 'Title', aliases: ['book', 'book title', 'name'] },
  { field: 'authors', header: 'Authors', aliases: ['author', 'author(s)', 'writer'] },
  { field: 'category', header: 'Genre', aliases: ['category', 'subject'] },
  { field: 'publisher', header: 'Publisher', aliases: [] },
  { field: 'publicationYear', header: 'Year', aliases: ['publication year', 'published', 'publication date'] },
  { field: 'format', header: 'Format', aliases: ['binding'] },
  { field: 'language', header: 'Language', aliases: [] },
  { field: 'copies', header: 'Copies', aliases: ['quantity', 'qty', 'count'] },
  { field: 'shelfCode', header: 'Shelf', aliases: ['shelf code', 'location'] },
  { field: 'replacementCost', header: 'Replacement cost', aliases: ['price', 'cost'] },
  { field: 'synopsis', header: 'Synopsis', aliases: ['description', 'summary'] },
];

let nextKey = 0;
const newKey = () => `row-${++nextKey}`;

/** Authors are separated by semicolons, or "and"/"&", since commas often sit inside names ("Tolkien, J.R.R."). */
export function splitAuthors(value: string): string[] {
  return value
    .split(/\s*;\s*|\s+&\s+|\s+and\s+/i)
    .map((a) => a.trim())
    .filter(Boolean);
}

/** ISBNs typed or pasted: split on lines, commas, spaces or semicolons; duplicates dropped. */
export function parseIsbnList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const key = raw.replace(/[^0-9Xx]/g, '').toUpperCase();
    if (!raw.trim() || seen.has(key)) continue;
    seen.add(key);
    out.push(raw.trim());
  }
  return out;
}

export function isValidIsbn(value: string): boolean {
  const digits = value.replace(/[^0-9Xx]/g, '');
  return digits.length === 10 || digits.length === 13;
}

/** Checks a draft row and fills in `issue`; returns a new object. */
export function checkRow(row: DraftRow): DraftRow {
  let issue: string | undefined;
  if (!row.title.trim()) issue = 'Add a title.';
  else if (row.isbn && !isValidIsbn(row.isbn)) issue = 'ISBN should have 10 or 13 digits.';
  else if (!Number.isInteger(row.copies) || row.copies < 1 || row.copies > MAX_COPIES) {
    issue = `Copies must be a whole number from 1 to ${MAX_COPIES}.`;
  }
  return { ...row, issue };
}

export function rowsFromLookup(results: BookLookupResult[], copies: number): DraftRow[] {
  return results.map((r) =>
    checkRow({
      key: newKey(),
      isbn: r.isbn,
      title: r.title ?? '',
      authors: r.authors,
      publisher: r.publisher,
      publicationYear: r.publicationYear,
      pages: r.pages,
      synopsis: r.synopsis,
      coverUrl: r.coverUrl,
      copies,
      note: r.existingBookId
        ? 'Already in the catalog: only copies will be added.'
        : !isValidIsbn(r.isbn)
          ? undefined
          : r.found
            ? undefined
            : 'Not found on Open Library. Type the title and author.',
    }),
  );
}

/** A suggested or donated book that has come in */
export type ArrivedBook = Pick<PurchaseSuggestionDto, 'title' | 'author' | 'isbn'> & { suggestionId?: string; donationId?: string };

/** One copy of a suggested or donated book, with its details when the ISBN lookup found them. */
export function rowFromSuggestion(s: ArrivedBook, found?: BookLookupResult): DraftRow {
  const [row] = rowsFromLookup([{ ...found, isbn: s.isbn ?? '', found: true, authors: found?.authors ?? [] }], 1);
  return checkRow({
    ...row,
    isbn: s.isbn ?? undefined,
    title: row.title || s.title,
    authors: row.authors.length ? row.authors : s.author ? [s.author] : [],
    suggestionId: s.suggestionId,
    donationId: s.donationId,
  });
}

/** Reads a spreadsheet saved as CSV. Returns rows, or an error message for the whole file. */
export function rowsFromCsv(text: string, defaultCopies: number): { rows: DraftRow[]; error?: string } {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], error: 'The file has no rows under the header.' };

  const header = table[0].map((h) => h.trim().toLowerCase());
  const index = new Map<keyof CatalogImportRow, number>();
  for (const col of COLUMNS) {
    const at = header.findIndex((h) => h === col.header.toLowerCase() || col.aliases.includes(h));
    if (at >= 0) index.set(col.field, at);
  }
  if (!index.has('title') && !index.has('isbn')) {
    return { rows: [], error: 'The header row needs a "Title" or an "ISBN" column. Download the template to see the layout.' };
  }
  const body = table.slice(1);
  if (body.length > MAX_IMPORT_ROWS) {
    return { rows: [], error: `The file has ${body.length} rows; import at most ${MAX_IMPORT_ROWS} at a time.` };
  }

  const cell = (r: string[], field: keyof CatalogImportRow) => {
    const at = index.get(field);
    return at === undefined ? '' : (r[at] ?? '').trim();
  };
  const num = (value: string) => {
    const n = Number(value.replace(/[^0-9.]/g, ''));
    return value && Number.isFinite(n) ? n : undefined;
  };

  const rows = body.map((r) => {
    const year = cell(r, 'publicationYear').match(/\d{4}/)?.[0];
    const copies = cell(r, 'copies');
    return checkRow({
      key: newKey(),
      isbn: cell(r, 'isbn') || undefined,
      title: cell(r, 'title'),
      authors: splitAuthors(cell(r, 'authors')),
      category: cell(r, 'category') || undefined,
      publisher: cell(r, 'publisher') || undefined,
      publicationYear: year ? Number(year) : undefined,
      format: cell(r, 'format') || undefined,
      language: cell(r, 'language') || undefined,
      copies: copies ? Number(copies) : defaultCopies,
      shelfCode: cell(r, 'shelfCode') || undefined,
      replacementCost: num(cell(r, 'replacementCost')),
      synopsis: cell(r, 'synopsis') || undefined,
    });
  });
  return { rows };
}

export function templateCsv(): string {
  return toCsv([
    COLUMNS.map((c) => c.header),
    ['978-0-14-118776-1', 'Animal Farm', 'George Orwell', 'Fiction', 'Penguin', 1945, 'Paperback', 'English', 2, 'F1-RA-S1', 350, ''],
    ['', 'A Book Without an ISBN', 'First Author; Second Author', 'Nonfiction', '', 2020, 'Hardcover', 'English', 1, '', '', 'Short description'],
  ]);
}

/** What is sent to the API: shelf falls back to the one chosen for the whole import. */
export function toImportRows(rows: DraftRow[], defaultShelf: string): CatalogImportRow[] {
  return rows.map(({ key: _key, note: _note, issue: _issue, ...row }) => ({
    ...row,
    title: row.title.trim(),
    isbn: row.isbn?.trim() || undefined,
    shelfCode: row.shelfCode?.trim() || defaultShelf.trim() || undefined,
  }));
}
