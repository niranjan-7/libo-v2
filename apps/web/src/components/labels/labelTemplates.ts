/** Sticker sheets copy labels can be printed on. All sizes in millimetres. */
export interface LabelTemplate {
  id: string;
  name: string;
  page: 'A4' | 'letter';
  pageWidth: number;
  pageHeight: number;
  columns: number;
  rows: number;
  labelWidth: number;
  labelHeight: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
}

export const LABEL_TEMPLATES: LabelTemplate[] = [
  {
    id: 'a4-21',
    name: 'A4 · 21 per sheet (63.5 × 38.1 mm, e.g. L7160)',
    page: 'A4',
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 7,
    labelWidth: 63.5,
    labelHeight: 38.1,
    marginTop: 15.15,
    marginLeft: 7.25,
    gapX: 2.5,
    gapY: 0,
  },
  {
    id: 'a4-24',
    name: 'A4 · 24 per sheet (63.5 × 33.9 mm, e.g. L7159)',
    page: 'A4',
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 8,
    labelWidth: 63.5,
    labelHeight: 33.9,
    marginTop: 12.9,
    marginLeft: 7.25,
    gapX: 2.5,
    gapY: 0,
  },
  {
    id: 'letter-30',
    name: 'US Letter · 30 per sheet (2⅝ × 1 in, e.g. 5160)',
    page: 'letter',
    pageWidth: 215.9,
    pageHeight: 279.4,
    columns: 3,
    rows: 10,
    labelWidth: 66.7,
    labelHeight: 25.4,
    marginTop: 12.7,
    marginLeft: 4.7,
    gapX: 3.2,
    gapY: 0,
  },
];

export const labelsPerSheet = (t: LabelTemplate) => t.columns * t.rows;

export interface LabelData {
  barcode: string;
  title: string;
  location?: string;
}

/**
 * Lays labels out into sheets. `skip` leaves that many positions empty at the start of the
 * first sheet, so a partly used sheet can go back through the printer.
 */
export function paginateLabels<T>(labels: T[], perSheet: number, skip = 0): (T | null)[][] {
  const start = Math.max(0, Math.min(Math.floor(skip), perSheet - 1));
  const cells: (T | null)[] = [...Array<null>(start).fill(null), ...labels];
  const sheets: (T | null)[][] = [];
  for (let i = 0; i < cells.length; i += perSheet) {
    const sheet = cells.slice(i, i + perSheet);
    while (sheet.length < perSheet) sheet.push(null);
    sheets.push(sheet);
  }
  return sheets;
}
