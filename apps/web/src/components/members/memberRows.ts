import { MemberImportRow, MemberImportRowResult } from '@library/contracts';
import { parseCsv, toCsv } from '../../lib/csv';

export const MAX_MEMBER_ROWS = 1000;
/** Rows sent in one call */
export const CHUNK = 100;

export interface MemberDraft {
  key: string;
  name: string;
  email: string;
  cardNumber: string;
  /** What the server said was wrong; cleared when the row is edited */
  problem?: string;
}

const COLUMNS: Record<'name' | 'email' | 'cardNumber', string[]> = {
  name: ['name', 'full name', 'member', 'member name', 'reader'],
  email: ['email', 'e-mail', 'email address', 'mail'],
  cardNumber: ['card number', 'card', 'card no', 'card no.', 'library card', 'membership number'],
};

let nextKey = 0;
export const emptyRow = (): MemberDraft => ({ key: `member-${++nextKey}`, name: '', email: '', cardNumber: '' });

export const templateCsv = () => toCsv([['Name', 'Email', 'Card number'], ['Asha Rao', 'asha@example.com', '']]);

export function rowsFromCsv(text: string): { rows: MemberDraft[]; error?: string } {
  const [header = [], ...body] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const at = (field: keyof typeof COLUMNS) => names.findIndex((h) => COLUMNS[field].includes(h));
  const [name, email, card] = [at('name'), at('email'), at('cardNumber')];
  if (name < 0 || email < 0) {
    return { rows: [], error: 'The first row needs a "Name" and an "Email" column. Download the template to see the layout.' };
  }
  if (body.length === 0) return { rows: [], error: 'The file has no rows under the header.' };
  if (body.length > MAX_MEMBER_ROWS) {
    return { rows: [], error: `That file has ${body.length} rows. Import at most ${MAX_MEMBER_ROWS} at a time.` };
  }
  return {
    rows: body.map((r) => ({
      ...emptyRow(),
      name: (r[name] ?? '').trim(),
      email: (r[email] ?? '').trim(),
      cardNumber: card < 0 ? '' : (r[card] ?? '').trim(),
    })),
  };
}

/** What has to be fixed in each row before sending, by its key. */
export function rowIssues(rows: MemberDraft[]): Map<string, string> {
  const issues = new Map<string, string>();
  const emails = new Set<string>();
  const cards = new Set<string>();
  for (const row of rows) {
    const email = row.email.trim().toLowerCase();
    const card = row.cardNumber.replace(/[\s-]/g, '').toUpperCase();
    if (row.name.trim().length < 2) issues.set(row.key, 'Add a name.');
    else if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(email)) issues.set(row.key, "That isn't an email address.");
    else if (emails.has(email)) issues.set(row.key, 'This email address is in the list twice.');
    else if (card && cards.has(card)) issues.set(row.key, 'This card number is in the list twice.');
    else if (row.problem) issues.set(row.key, row.problem);
    emails.add(email);
    if (card) cards.add(card);
  }
  return issues;
}

export const toRequestRow = (row: MemberDraft): MemberImportRow => ({
  name: row.name.trim(),
  email: row.email.trim(),
  ...(row.cardNumber.trim() ? { cardNumber: row.cardNumber.trim() } : {}),
});

/** The link that goes with a result. After #, so it doesn't end up in server logs. */
export const linkFor = (result: Pick<MemberImportRowResult, 'status' | 'token'>): string =>
  !result.token
    ? ''
    : result.status === 'invited'
      ? `${window.location.origin}/?invite=${result.token}`
      : `${window.location.origin}/welcome#${result.token}`;
