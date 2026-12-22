import { toCsv } from './csv';

/** Hands the browser a CSV file to save, with the mark Excel needs to read it as UTF-8. */
export function saveCsv(filename: string, rows: (string | number)[][]): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
