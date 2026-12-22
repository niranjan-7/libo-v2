import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookLookupResult, CatalogImportResponse } from '@library/contracts';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ScanBarcode, Trash2, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Textarea, TextInput } from '../ui/Input';
import { useToast } from '../ui/Toast';
import {
  ArrivedBook,
  DraftRow,
  MAX_COPIES,
  MAX_IMPORT_ROWS,
  checkRow,
  parseIsbnList,
  rowsFromCsv,
  rowFromSuggestion,
  rowsFromLookup,
  splitAuthors,
  templateCsv,
  toImportRows,
} from './importRows';

interface ImportBooksDialogProps {
  isOpen: boolean;
  onClose: () => void;
  orgId: string;
  libraryId: string;
  /** Starts with a book that was suggested or donated and has now arrived */
  suggestion?: ArrivedBook;
}

type Mode = 'isbn' | 'file';
const LOOKUP_CHUNK = 50;

const cellInput: React.CSSProperties = {
  width: '100%',
  border: '1px solid var(--border)',
  borderRadius: '8px',
  padding: '6px 8px',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: '13px',
};
const th: React.CSSProperties = { textAlign: 'left', padding: '8px', fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase' };
const td: React.CSSProperties = { padding: '6px 8px', verticalAlign: 'top' };

/**
 * Adds many books at once, either from a list of ISBNs (details filled in from Open Library)
 * or from a spreadsheet saved as CSV. Everything is shown for checking before it is saved.
 */
export const ImportBooksDialog: React.FC<ImportBooksDialogProps> = ({ isOpen, onClose, orgId, libraryId, suggestion }) => {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<Mode>('isbn');
  const [isbnText, setIsbnText] = useState('');
  const [defaultCopies, setDefaultCopies] = useState(1);
  const [defaultShelf, setDefaultShelf] = useState('');
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<CatalogImportResponse | null>(null);

  const reset = () => {
    setRows([]);
    setIsbnText('');
    setFileError(null);
    setResult(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const lookUp = async () => {
    const isbns = parseIsbnList(isbnText);
    if (isbns.length === 0) return;
    if (rows.length + isbns.length > MAX_IMPORT_ROWS) {
      showToast(`Import at most ${MAX_IMPORT_ROWS} books at a time.`, 'error');
      return;
    }
    setLooking(true);
    try {
      const found: BookLookupResult[] = [];
      for (let i = 0; i < isbns.length; i += LOOKUP_CHUNK) {
        found.push(...(await api.catalog.lookupIsbns(orgId, libraryId, isbns.slice(i, i + LOOKUP_CHUNK))));
      }
      setRows((prev) => [...prev, ...rowsFromLookup(found, defaultCopies)]);
      setIsbnText('');
    } catch (err) {
      showToast((err as Error).message || 'The ISBN lookup failed', 'error');
    } finally {
      setLooking(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !suggestion) return;
    let current = true;
    setRows([rowFromSuggestion(suggestion)]);
    if (!suggestion.isbn) return;
    setLooking(true);
    api.catalog
      .lookupIsbns(orgId, libraryId, [suggestion.isbn])
      .then(([found]) => current && setRows([rowFromSuggestion(suggestion, found)]))
      .catch(() => undefined) // the title and author are filled in already
      .finally(() => current && setLooking(false));
    return () => {
      current = false;
    };
  }, [isOpen, suggestion, orgId, libraryId]);

  const readFile = async (file: File) => {
    setFileError(null);
    if (file.size > 2 * 1024 * 1024) {
      setFileError('That file is over 2 MB. Split it into smaller files.');
      return;
    }
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
      setFileError('Choose a .csv file. In Excel or Google Sheets, use File › Save as / Download › CSV.');
      return;
    }
    const parsed = rowsFromCsv(await file.text(), defaultCopies);
    if (parsed.error) setFileError(parsed.error);
    else setRows(parsed.rows);
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF', templateCsv()], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'book-import-template.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const update = (key: string, patch: Partial<DraftRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? checkRow({ ...r, ...patch }) : r)));
  const remove = (key: string) => setRows((prev) => prev.filter((r) => r.key !== key));

  const blocked = rows.filter((r) => r.issue).length;
  const totalCopies = rows.reduce((n, r) => n + (Number.isFinite(r.copies) ? r.copies : 0), 0);

  const save = async () => {
    setSaving(true);
    try {
      const response = await api.catalog.importBooks(orgId, libraryId, {
        rows: toImportRows(rows, defaultShelf),
        findCovers: true,
      });
      setResult(response);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['catalog', orgId, libraryId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', orgId, libraryId] }),
        queryClient.invalidateQueries({ queryKey: ['suggestions', orgId, libraryId] }),
        queryClient.invalidateQueries({ queryKey: ['donations', orgId, libraryId] }),
      ]);
      if (response.failed === 0) showToast(`Added ${response.copiesAdded} copies.`, 'success');
    } catch (err) {
      showToast((err as Error).message || 'The import failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const footer = result ? (
    <>
      {!suggestion && <Button variant="ghost" onClick={reset}>Import more</Button>}
      <Button variant="primary" onClick={close}>Done</Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={close}>Cancel</Button>
      <Button
        variant="primary"
        onClick={save}
        isLoading={saving}
        disabled={rows.length === 0 || blocked > 0 || saving || (!!suggestion && looking)}
      >
        {rows.length === 0
          ? 'Import'
          : `Import ${rows.length} ${rows.length === 1 ? 'book' : 'books'} (${totalCopies} ${totalCopies === 1 ? 'copy' : 'copies'})`}
      </Button>
    </>
  );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={close}
      size="xl"
      title={suggestion ? 'Add the book that arrived' : 'Import books'}
      description={suggestion ? 'Check the details, copies and shelf. Whoever asked for it or gave it is told.' : 'Add many books at once. New copies get the next free barcodes and start as available.'}
      icon={<Upload size={18} />}
      footer={footer}
    >
      {result ? (
        <ImportResult result={result} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div role="tablist" aria-label="Import from" style={{ display: suggestion ? 'none' : 'flex', gap: '8px' }}>
            <button
              role="tab"
              aria-selected={mode === 'isbn'}
              className={`btn ${mode === 'isbn' ? 'primary' : 'ghost'} sm`}
              onClick={() => setMode('isbn')}
            >
              <ScanBarcode size={14} /> By ISBN
            </button>
            <button
              role="tab"
              aria-selected={mode === 'file'}
              className={`btn ${mode === 'file' ? 'primary' : 'ghost'} sm`}
              onClick={() => setMode('file')}
            >
              <FileSpreadsheet size={14} /> From a spreadsheet
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <FormField label="Copies of each book" hint="Used when a row doesn't say.">
              <TextInput
                type="number"
                min={1}
                max={MAX_COPIES}
                value={defaultCopies}
                onChange={(e) => setDefaultCopies(Math.max(1, Math.min(MAX_COPIES, Number(e.target.value) || 1)))}
              />
            </FormField>
            <FormField label="Shelf for new copies" hint="A shelf code like F1-RA-S1. Left empty: the first shelf.">
              <TextInput value={defaultShelf} placeholder="F1-RA-S1" onChange={(e) => setDefaultShelf(e.target.value)} />
            </FormField>
          </div>

          {suggestion ? null : mode === 'isbn' ? (
            <FormField
              label="ISBNs"
              hint="Type, paste or scan ISBNs, one per line. Details and covers come from Open Library."
            >
              <Textarea
                aria-label="ISBNs"
                value={isbnText}
                placeholder={'9780141187761\n978-0-06-112008-4'}
                onChange={(e) => setIsbnText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void lookUp();
                }}
              />
              <div style={{ marginTop: '8px' }}>
                <Button size="sm" variant="secondary" onClick={lookUp} isLoading={looking} disabled={!isbnText.trim() || looking}>
                  Look up
                </Button>
              </div>
            </FormField>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                Save your spreadsheet as CSV (Excel: File › Save As › CSV; Google Sheets: File › Download › CSV).
                Columns: Title or ISBN is required; Authors (separate several with ;), Genre, Publisher, Year,
                Format, Language, Copies, Shelf, Replacement cost and Synopsis are optional.
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <Button size="sm" variant="secondary" iconLeft={<Upload size={14} />} onClick={() => fileRef.current?.click()}>
                  Choose CSV file
                </Button>
                <Button size="sm" variant="ghost" iconLeft={<Download size={14} />} onClick={downloadTemplate}>
                  Download template
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="CSV file"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void readFile(file);
                    e.target.value = '';
                  }}
                />
              </div>
              {fileError && (
                <p role="alert" style={{ margin: 0, color: 'var(--status-danger-text)', fontSize: '13px', fontWeight: 600 }}>
                  {fileError}
                </p>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <strong style={{ fontSize: '13px' }}>
                  Check before importing ({rows.length} {rows.length === 1 ? 'book' : 'books'})
                </strong>
                {blocked > 0 && (
                  <span style={{ fontSize: '12px', color: 'var(--status-danger-text)', fontWeight: 600 }}>
                    {blocked} {blocked === 1 ? 'row needs' : 'rows need'} fixing
                  </span>
                )}
              </div>
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid var(--border)', borderRadius: '10px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead style={{ position: 'sticky', top: 0, background: 'var(--surface)' }}>
                    <tr>
                      <th style={th}>ISBN</th>
                      <th style={th}>Title</th>
                      <th style={th}>Authors</th>
                      <th style={th}>Genre</th>
                      <th style={{ ...th, width: '70px' }}>Copies</th>
                      <th style={{ ...th, width: '110px' }}>Shelf</th>
                      <th style={{ ...th, width: '40px' }} aria-label="Remove" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <React.Fragment key={r.key}>
                        <tr style={{ borderTop: '1px solid var(--border)' }}>
                          <td style={{ ...td, fontFamily: 'monospace', fontSize: '12px' }}>{r.isbn || '—'}</td>
                          <td style={td}>
                            <input
                              style={cellInput}
                              aria-label={`Title, row ${i + 1}`}
                              value={r.title}
                              onChange={(e) => update(r.key, { title: e.target.value })}
                            />
                          </td>
                          <td style={td}>
                            <input
                              style={cellInput}
                              aria-label={`Authors, row ${i + 1}`}
                              value={r.authors.join('; ')}
                              onChange={(e) => update(r.key, { authors: splitAuthors(e.target.value) })}
                            />
                          </td>
                          <td style={td}>
                            <input
                              style={cellInput}
                              aria-label={`Genre, row ${i + 1}`}
                              value={r.category ?? ''}
                              onChange={(e) => update(r.key, { category: e.target.value || undefined })}
                            />
                          </td>
                          <td style={td}>
                            <input
                              style={cellInput}
                              type="number"
                              min={1}
                              max={MAX_COPIES}
                              aria-label={`Copies, row ${i + 1}`}
                              value={Number.isFinite(r.copies) ? r.copies : ''}
                              onChange={(e) => update(r.key, { copies: Number(e.target.value) })}
                            />
                          </td>
                          <td style={td}>
                            <input
                              style={cellInput}
                              aria-label={`Shelf, row ${i + 1}`}
                              placeholder={defaultShelf || 'Default'}
                              value={r.shelfCode ?? ''}
                              onChange={(e) => update(r.key, { shelfCode: e.target.value || undefined })}
                            />
                          </td>
                          <td style={td}>
                            <button
                              className="btn ghost sm"
                              aria-label={`Remove row ${i + 1}`}
                              onClick={() => remove(r.key)}
                              style={{ padding: '6px' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                        {(r.issue || r.note) && (
                          <tr>
                            <td />
                            <td colSpan={6} style={{ padding: '0 8px 8px', fontSize: '12px', fontWeight: 600 }}>
                              {r.note && <div style={{ color: 'var(--status-warning-text)' }}>{r.note}</div>}
                              {r.issue && <div style={{ color: 'var(--status-danger-text)' }}>{r.issue}</div>}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
};

const ImportResult: React.FC<{ result: CatalogImportResponse }> = ({ result }) => {
  const errors = result.results.filter((r) => r.status === 'error');
  const added = result.results.filter((r) => r.status === 'copies_added').length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
        <CheckCircle2 size={20} color="var(--status-success-text, var(--accent))" />
        <div>
          <strong>
            {result.created} new {result.created === 1 ? 'book' : 'books'}, {result.copiesAdded}{' '}
            {result.copiesAdded === 1 ? 'copy' : 'copies'} added
          </strong>
          {added > 0 && (
            <div style={{ fontSize: '13px', color: 'var(--muted)' }}>
              {added} {added === 1 ? 'book was' : 'books were'} already in the catalog, so only copies were added.
            </div>
          )}
          <div style={{ fontSize: '13px', color: 'var(--muted)' }}>
            Covers for new books are being looked up and appear within a minute. Any still missing can be
            retried with Find covers.
          </div>
        </div>
      </div>
      {errors.length > 0 && (
        <div role="alert" style={{ border: '1px solid var(--status-danger-border)', background: 'var(--status-danger-bg)', borderRadius: '10px', padding: '12px' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', fontWeight: 700, marginBottom: '6px' }}>
            <AlertTriangle size={16} /> {errors.length} {errors.length === 1 ? 'row was' : 'rows were'} not imported
          </div>
          <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px' }}>
            {errors.map((e) => (
              <li key={e.row}>
                Row {e.row} ({e.title}): {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
