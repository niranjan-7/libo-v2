import React, { useState } from 'react';
import { useMutation, useQuery, UseQueryResult } from '@tanstack/react-query';
import { PERIODICAL_FREQUENCIES, PeriodicalDto, PeriodicalFrequency, PeriodicalKind, SavePeriodicalRequest } from '@library/contracts';
import { Plus } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { periodicalsApi } from '../../api/engagement';
import { formatDate, formatMonth, localDay } from '../../lib/dates';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { Tip } from '../preferences/Tip';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { useCopyCareAction, useRefreshCopyCare } from './queries';

const FREQUENCY: Record<PeriodicalFrequency, string> = {
  DAILY: 'Every day', WEEKLY: 'Every week', FORTNIGHTLY: 'Every two weeks', MONTHLY: 'Every month', QUARTERLY: 'Every three months',
};
const issueName = (p: PeriodicalDto, day: string) => (p.frequency === 'MONTHLY' || p.frequency === 'QUARTERLY' ? formatMonth(day) : formatDate(day));

type Open = { kind: 'edit'; periodical: PeriodicalDto | null } | { kind: 'end' | 'missing'; periodical: PeriodicalDto } | { kind: 'checkIn'; periodical: PeriodicalDto; issueId?: string; label: string };

/** Subscriptions: issues are checked in as they come, and late or missing ones stand out. */
export const PeriodicalsTab: React.FC<{ query: UseQueryResult<PeriodicalDto[]>; onSelectBook: (bookId: string) => void }> = ({ query, onSelectBook }) => {
  const { run } = useCopyCareAction();
  const [open, setOpen] = useState<Open | null>(null);
  return (
    <div className="stack-form">
      <div>
        <Button variant="primary" size="sm" iconLeft={<Plus size={14} />} onClick={() => setOpen({ kind: 'edit', periodical: null })}>
          Add a magazine or newspaper
        </Button>
      </div>
      <SectionStatus query={query} loadingMessage="Loading magazines...">
        {(list) =>
          list.length === 0 ? (
            <><EmptyState title="No subscriptions" description="Add a magazine or newspaper the library takes, and check in its issues as they arrive." />
<Tip>Each issue becomes a copy in the catalog. A late one is marked here, so you can ask the publisher in time.</Tip></>
          ) : (
            <ul className="card plain-list">
              {list.map((p) => (
                <li key={p.periodicalId}>
                  <div>
                    <button type="button" className="link-button" onClick={() => onSelectBook(p.bookId)}>
                      {p.title}
                    </button>{' '}
                    {p.late && <Pill variant="red">Late</Pill>} {p.missing.length > 0 && <Pill variant="yellow">{p.missing.length} missing</Pill>}
                    <p>
                      {FREQUENCY[p.frequency]}. {p.late ? 'Was expected' : 'Next expected'} on {formatDate(p.nextDueOn)}.
                    </p>
                    <small>
                      {p.received} {p.received === 1 ? 'issue' : 'issues'} here · Shelf {p.shelfCode} · {p.libraryOnly ? 'Read here only' : 'Lent'}
                      {p.archiveAfterMonths && ` · Put away after ${p.archiveAfterMonths} months`}
                    </small>
                    {p.missing.map((i) => (
                      <p key={i.issueId}>
                        Missing: {i.label}{' '}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`It came after all: ${p.title}, ${i.label}`}
                          onClick={() => setOpen({ kind: 'checkIn', periodical: p, issueId: i.issueId, label: issueName(p, i.dueOn) })}
                        >
                          It came after all
                        </Button>
                      </p>
                    ))}
                  </div>
                  <div className="row-actions">
                    <Button
                      size="sm"
                      variant="primary"
                      aria-label={`Check in an issue of ${p.title}`}
                      onClick={() => setOpen({ kind: 'checkIn', periodical: p, label: issueName(p, p.nextDueOn) })}
                    >
                      Check in
                    </Button>
                    {p.late && (
                      <Button size="sm" aria-label={`${p.title} didn't come`} onClick={() => setOpen({ kind: 'missing', periodical: p })}>
                        Didn't come
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" aria-label={`Edit ${p.title}`} onClick={() => setOpen({ kind: 'edit', periodical: p })}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Stop ${p.title}`} onClick={() => setOpen({ kind: 'end', periodical: p })}>
                      Stop
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {open?.kind === 'edit' && <PeriodicalDialog periodical={open.periodical} onClose={() => setOpen(null)} />}
      {open?.kind === 'checkIn' && <CheckInDialog {...open} onClose={() => setOpen(null)} />}
      {open?.kind === 'missing' && (
        <ConfirmDialog
          title="This issue didn't come?"
          description={`${open.periodical.title}, expected on ${formatDate(open.periodical.nextDueOn)}, goes on the list of missing issues. The next one is expected after that.`}
          confirmLabel="Mark as missing"
          onConfirm={async () => {
            await run((o, l) => periodicalsApi.markMissing(o, l, open.periodical.periodicalId), 'Marked as missing.');
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'end' && (
        <ConfirmDialog
          title={`Stop "${open.periodical.title}"?`}
          description="No more issues are expected. Those already here stay in the catalog. You can add it again later."
          confirmLabel="Stop"
          onConfirm={async () => {
            await run((o, l) => periodicalsApi.end(o, l, open.periodical.periodicalId), 'Stopped.');
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
};

const CheckInDialog: React.FC<{ periodical: PeriodicalDto; issueId?: string; label: string; onClose: () => void }> = ({ periodical, issueId, label: suggested, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshCopyCare();
  const [label, setLabel] = useState(suggested);
  const [copies, setCopies] = useState('1');
  const checkIn = useMutation({
    mutationFn: () => periodicalsApi.checkIn(orgId!, libraryId!, periodical.periodicalId, { issueId, label, copies: Number(copies) }),
    onSuccess: refresh,
  });
  return (
    <Dialog isOpen onClose={onClose} title={`Check in ${periodical.title}`}>
      {checkIn.data ? (
        <div className="stack-form">
          <p role="status" style={{ margin: 0 }}>
            Checked in as {checkIn.data.barcodes.join(', ')}. You can print labels in Copy Inventory.
          </p>
          <div className="dialog-actions">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            checkIn.mutate();
          }}
        >
          <div className="two-fields">
            <FormField label="Issue" required hint="What readers see" htmlFor="issue-label">
              <TextInput id="issue-label" required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
            </FormField>
            <FormField label="Copies" required htmlFor="issue-copies">
              <TextInput id="issue-copies" type="number" required min={1} max={50} value={copies} onChange={(e) => setCopies(e.target.value)} />
            </FormField>
          </div>
          {checkIn.isError && (
            <p role="alert" className="form-problem">
              {(checkIn.error as Error).message}
            </p>
          )}
          <div className="dialog-actions">
            <Button type="button" onClick={onClose}>
              Go back
            </Button>
            <Button type="submit" variant="primary" disabled={checkIn.isPending}>
              {checkIn.isPending ? 'Checking in...' : 'Check in'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
};

const PeriodicalDialog: React.FC<{ periodical: PeriodicalDto | null; onClose: () => void }> = ({ periodical, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const refresh = useRefreshCopyCare();
  const [form, setForm] = useState<SavePeriodicalRequest>({
    title: periodical?.title ?? '',
    kind: periodical?.kind ?? 'MAGAZINE',
    publisher: periodical?.publisher ?? '',
    frequency: periodical?.frequency ?? 'MONTHLY',
    nextDueOn: periodical?.nextDueOn ?? localDay(new Date()),
    libraryOnly: periodical?.libraryOnly ?? true,
    archiveAfterMonths: periodical ? periodical.archiveAfterMonths : 12,
    shelfId: periodical?.shelfId ?? '',
  });
  const set = (change: Partial<SavePeriodicalRequest>) => setForm({ ...form, ...change });
  const shelves = useQuery({
    queryKey: ['shelves', orgId, libraryId],
    queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getShelves(orgId!, libraryId!)),
  });
  const save = useMutation({
    mutationFn: async () => {
      await (periodical ? periodicalsApi.update(orgId!, libraryId!, periodical.periodicalId, form) : periodicalsApi.create(orgId!, libraryId!, form));
    },
    onSuccess: () => {
      showToast('Saved.', 'success');
      void refresh();
      onClose();
    },
  });
  return (
    <Dialog isOpen onClose={onClose} title={periodical ? `Edit ${periodical.title}` : 'Add a magazine or newspaper'}>
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="two-fields">
          <FormField label="Title" required htmlFor="per-title">
            <TextInput id="per-title" required maxLength={300} value={form.title} onChange={(e) => set({ title: e.target.value })} />
          </FormField>
          <FormField label="Kind" htmlFor="per-kind">
            <Select
              id="per-kind"
              value={form.kind}
              onChange={(e) => set({ kind: e.target.value as PeriodicalKind })}
              options={[{ value: 'MAGAZINE', label: 'Magazine' }, { value: 'NEWSPAPER', label: 'Newspaper' }]}
            />
          </FormField>
        </div>
        {!periodical && (
          <FormField label="Publisher" htmlFor="per-publisher">
            <TextInput id="per-publisher" maxLength={255} value={form.publisher} onChange={(e) => set({ publisher: e.target.value })} />
          </FormField>
        )}
        <div className="two-fields">
          <FormField label="Comes" htmlFor="per-frequency">
            <Select
              id="per-frequency"
              value={form.frequency}
              onChange={(e) => set({ frequency: e.target.value as PeriodicalFrequency })}
              options={PERIODICAL_FREQUENCIES.map((f) => ({ value: f, label: FREQUENCY[f] }))}
            />
          </FormField>
          <FormField label="Next issue on" required htmlFor="per-next">
            <TextInput id="per-next" type="date" required value={form.nextDueOn} onChange={(e) => set({ nextDueOn: e.target.value })} />
          </FormField>
          <FormField label="Shelf" required htmlFor="per-shelf" error={shelves.isError ? (shelves.error as Error).message : undefined}>
            <Select
              id="per-shelf"
              required
              value={form.shelfId}
              onChange={(e) => set({ shelfId: e.target.value })}
              options={[{ value: '', label: 'Choose a shelf' }, ...(shelves.data ?? []).map((s) => ({ value: s.locationId, label: `${s.code} · ${s.name}` }))]}
            />
          </FormField>
          <FormField label="Put issues away after (months)" hint="Empty: keep them all" htmlFor="per-archive">
            <TextInput
              id="per-archive"
              type="number"
              min={1}
              max={120}
              value={form.archiveAfterMonths ?? ''}
              onChange={(e) => set({ archiveAfterMonths: e.target.value ? Number(e.target.value) : null })}
            />
          </FormField>
        </div>
        <label className="check-row">
          <input type="checkbox" checked={form.libraryOnly} onChange={(e) => set({ libraryOnly: e.target.checked })} />
          New issues are read here only, not lent
        </label>
        {save.isError && (
          <p role="alert" className="form-problem">
            {(save.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Go back
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
