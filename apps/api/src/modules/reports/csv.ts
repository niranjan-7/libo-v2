/**
 * CSV that opens cleanly in Excel, Google Sheets and Numbers.
 *
 * - Starts with a byte-order mark so Excel reads UTF-8 (names like "Liam O’Connor").
 * - Quotes fields with commas, quotes or line breaks (RFC 4180), and uses CRLF line ends.
 * - Text starting with = + - @ (or a tab / carriage return) gets a leading apostrophe, so a
 *   book title or name can't run as a spreadsheet formula when the file is opened.
 *   Numbers are written as they are, so negative amounts stay numeric.
 */
export type CsvValue = string | number | boolean | null | undefined | Date;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: CsvValue[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
