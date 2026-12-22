export interface Book {
  title: string;
  author: string;
  year: number;
  rack: string;
  shelf: number;
  /** When it is out: the day it is due back. */
  due?: string;
}

/** Lower case, no accents, no punctuation. */
export const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f’']/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function trigrams(word: string): Set<string> {
  const s = `  ${word} `;
  const out = new Set<string>();
  for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
  return out;
}

/** How alike two words are, 0 to 1, by the three-letter pieces they share. PostgreSQL's pg_trgm works the same way. */
export function likeness(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length > 1 && b.startsWith(a)) return 0.9;
  const x = trigrams(a);
  const y = trigrams(b);
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared);
}

const CLOSE_ENOUGH = 0.3;
const SMALL_WORDS = new Set(['the', 'of', 'a', 'an', 'and', 'by', 'in', 'to']);

/** Books that match every word typed, closest first. */
export function search(books: Book[], query: string): Book[] {
  const typed = plain(query).split(' ').filter(Boolean);
  const words = typed.length > 1 ? typed.filter((w) => !SMALL_WORDS.has(w)) : typed;
  if (!words.length) return [];
  return books
    .map((book) => {
      const own = plain(`${book.title} ${book.author} ${book.year}`).split(' ');
      const best = words.map((w) => Math.max(...own.map((o) => likeness(w, o))));
      return { book, worst: Math.min(...best), score: best.reduce((a, b) => a + b, 0) / best.length };
    })
    .filter((r) => r.worst >= CLOSE_ENOUGH)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.book);
}
