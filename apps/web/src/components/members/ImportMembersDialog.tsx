import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MemberImportRowResult } from '@library/contracts';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { parseCsv } from '../../lib/csv';
import { saveCsv } from '../../lib/saveFile';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Switch } from '../ui/Switch';
import { CHUNK, MemberDraft, emptyRow, linkFor, rowIssues, rowsFromCsv, templateCsv, toRequestRow } from './memberRows';

interface Done {
  draft: MemberDraft;
  result: MemberImportRowResult;
}
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Adds many readers from a CSV. Everything is shown for checking first, and rows that fail stay to be fixed. */
export const ImportMembersDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<MemberDraft[]>([]);
  const [sendEmails, setSendEmails] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [done, setDone] = useState<Done[]>([]);
  const [emailing, setEmailing] = useState(false);
  const issues = rowIssues(rows);
  const withLinks = done.filter((d) => d.result.token);

  const readFile = async (file: File) => {
    setError('');
    if (file.size > 2 * 1024 * 1024) return setError('That file is over 2 MB. Split it into smaller files.');
    const parsed = rowsFromCsv(await file.text());
    if (parsed.error) setError(parsed.error);
    else setRows(parsed.rows);
  };
  const update = (key: string, change: Partial<MemberDraft>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change, problem: undefined } : r)));

  const save = async () => {
    setError('');
    let left = rows;
    const finished: Done[] = [];
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        setProgress(`${i} of ${rows.length}`);
        const part = rows.slice(i, i + CHUNK);
        const response = await api.members.import(orgId!, libraryId!, { rows: part.map(toRequestRow), sendEmails });
        if (response.emailing) setEmailing(true);
        const results = new Map(response.results.map((result) => [part[result.row - 1].key, result]));
        for (const draft of part) {
          const result = results.get(draft.key);
          if (result && result.status !== 'error') finished.push({ draft, result });
        }
        left = left.flatMap((r) => {
          const result = results.get(r.key);
          return !result ? [r] : result.status === 'error' ? [{ ...r, problem: result.message }] : [];
        });
      }
    } catch (err) {
      setError(`${(err as Error).message} The people below weren't added; you can try again.`);
    }
    // Kept even if a later part failed: these links are shown only once.
    setDone((all) => [...all, ...finished]);
    setRows(left);
    setProgress(null);
    void queryClient.invalidateQueries({ queryKey: ['members'] });
  };

  const download = () =>
    saveCsv('member-links.csv', [
      ['Name', 'Email', 'Card number', 'Link'],
      ...withLinks.map(({ draft, result }) => [draft.name, draft.email, result.cardNumber ?? '', linkFor(result)]),
    ]);
  const count = (status: MemberImportRowResult['status']) => done.filter((d) => d.result.status === status).length;

  return (
    <Dialog
      isOpen
      onClose={onClose}
      size="xl"
      title="Import members"
      description="Add many readers at once. They can borrow straight away, and choose a password with their own link."
      icon={<Upload size={18} />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={!!progress}>
            {done.length ? 'Done' : 'Cancel'}
          </Button>
          {(rows.length > 0 || done.length === 0) && (
            <Button variant="primary" onClick={save} disabled={rows.length === 0 || issues.size > 0 || !!progress}>
              {progress ? `Adding ${progress}...` : rows.length ? `Add ${people(rows.length)}` : 'Add'}
            </Button>
          )}
        </>
      }
    >
      <div className="stack-form">
        {done.length > 0 && (
          <div role="status" className="card import-done">
            <strong>{people(count('added'))} added.</strong>
            <ul>
              {count('invited') > 0 && <li>{people(count('invited'))} already had an account elsewhere and must accept an invitation first.</li>}
              {count('already_member') > 0 && <li>{people(count('already_member'))} already belonged to this library.</li>}
              {withLinks.length > 0 && (
                <li>
                  {emailing ? 'Their links are being emailed. ' : 'Give each person their own link. '}
                  Links work for 30 days and are shown only now; you can make new ones later under Not signed in yet.
                </li>
              )}
            </ul>
            {withLinks.length > 0 && (
              <Button size="sm" iconLeft={<Download size={14} />} onClick={download}>
                Download the links
              </Button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="form-problem">
            {error}
          </p>
        )}
        {done.length === 0 && (
          <div className="row-actions">
            <Button size="sm" iconLeft={<Upload size={14} />} onClick={() => fileRef.current?.click()}>
              Choose CSV file
            </Button>
            <Button size="sm" variant="ghost" iconLeft={<Download size={14} />} onClick={() => saveCsv('member-import-template.csv', parseCsv(templateCsv()))}>
              Download template
            </Button>
            <Button size="sm" variant="ghost" iconLeft={<Plus size={14} />} onClick={() => setRows([...rows, emptyRow()])}>
              Add a row
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file of members"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void readFile(file);
              }}
            />
          </div>
        )}
        {rows.length > 0 && (
          <>
            <p className="home-empty">
              {issues.size > 0 ? `${issues.size} of ${rows.length} rows need fixing.` : `Check the list, then add ${people(rows.length)}.`}
            </p>
            <div className="member-rows">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Card number (optional)</th>
                    <th aria-label="Remove" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <React.Fragment key={r.key}>
                      <tr>
                        {(['name', 'email', 'cardNumber'] as const).map((field) => (
                          <td key={field}>
                            <input
                              aria-label={`${{ name: 'Name', email: 'Email', cardNumber: 'Card number' }[field]}, row ${i + 1}`}
                              value={r[field]}
                              maxLength={field === 'email' ? 255 : field === 'name' ? 100 : 30}
                              placeholder={field === 'cardNumber' ? 'New number' : undefined}
                              onChange={(e) => update(r.key, { [field]: e.target.value })}
                            />
                          </td>
                        ))}
                        <td>
                          <button type="button" className="btn ghost sm" aria-label={`Remove row ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                      {issues.has(r.key) && (
                        <tr>
                          <td colSpan={4} className="form-problem">
                            {issues.get(r.key)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <Switch
              label="Email each person their link"
              description="Needs email to be set up on the server. You can download the links either way."
              checked={sendEmails}
              onChange={setSendEmails}
            />
          </>
        )}
      </div>
    </Dialog>
  );
};
