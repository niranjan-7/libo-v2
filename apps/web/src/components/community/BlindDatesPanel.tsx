import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BlindDateDto, StaffBlindDateDto } from '@library/contracts';
import { Plus } from 'lucide-react';
import { withSignal } from '../../api/client';
import { blindDatesApi } from '../../api/engagement';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { CameraScanButton } from '../scanner/CameraScanner';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { FormField, Textarea, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const EMPTY = { barcode: '', teaser: '', genre: '' };

/** Books chosen by a teaser. Readers ask for one by its number; staff see which book it is. */
export const BlindDatesPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const key = ['blindDates', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const query = useQuery<(BlindDateDto | StaffBlindDateDto)[]>({
    queryKey: [...key, isStaff],
    queryFn: ({ signal }) => withSignal(signal, () => (isStaff ? blindDatesApi.all(orgId!, libraryId!) : blindDatesApi.list(orgId!, libraryId!))),
    enabled: !!orgId && !!libraryId,
  });
  const remove = useMutation({
    mutationFn: (id: string) => blindDatesApi.remove(orgId!, libraryId!, id),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  return (
    <div className="stack-form">
      <div className="card-title-row">
        <div>
          <p className="home-empty">
            {isStaff
              ? 'Wrap a book, write its number on it and tease it here. The title shows once someone borrows it.'
              : 'Pick one by its teaser and ask for its number at the desk. You find out which book it is when you borrow it.'}
          </p>
        </div>
        {isStaff && (
          <Button size="sm" variant="primary" iconLeft={<Plus size={14} />} onClick={() => setForm(EMPTY)}>
            Add a blind date
          </Button>
        )}
      </div>
      <SectionStatus query={query} loadingMessage="Loading blind dates...">
        {(dates) =>
          dates.length === 0 ? (
            <EmptyState title="No blind dates right now" description="Come back soon." />
          ) : (
            <ul className="blind-dates">
              {dates.map((d) => (
                <li key={d.blindDateId} className="card">
                  <span className="blind-date-number">No. {d.number}</span> <Pill>{d.genre}</Pill>
                  <p>{d.teaser}</p>
                  {'bookTitle' in d && (
                    <>
                      <small>
                        For staff: {d.bookTitle} ({d.barcode}).{!d.shown && " Not on the shelf, so readers don't see it."}
                      </small>
                      <div className="row-actions">
                        <Button size="sm" variant="ghost" disabled={remove.isPending} aria-label={`Take off number ${d.number}`} onClick={() => remove.mutate(d.blindDateId)}>
                          Take off
                        </Button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {form && (
        <ConfirmDialog
          title="Add a blind date"
          confirmLabel="Add it"
          onConfirm={async () => {
            const { number } = await blindDatesApi.add(orgId!, libraryId!, form);
            setForm(null);
            showToast(`It is number ${number}. Write that on the wrapping.`, 'success');
            void refresh();
          }}
          onClose={() => setForm(null)}
        >
          <FormField label="Copy's barcode" required htmlFor="blind-barcode">
            <div style={{ display: 'flex', gap: '8px' }}>
              <TextInput id="blind-barcode" required maxLength={100} autoComplete="off" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
              <CameraScanButton kind="copy" label="Scan the copy" onScanned={(barcode) => setForm({ ...form, barcode })} />
            </div>
          </FormField>
          <FormField label="Teaser" required hint="Without the title or the author" htmlFor="blind-teaser">
            <Textarea id="blind-teaser" rows={3} required minLength={10} maxLength={500} value={form.teaser} onChange={(e) => setForm({ ...form, teaser: e.target.value })} />
          </FormField>
          <FormField label="Kind of book" required htmlFor="blind-genre">
            <TextInput id="blind-genre" required maxLength={100} placeholder="Mystery" value={form.genre} onChange={(e) => setForm({ ...form, genre: e.target.value })} />
          </FormField>
        </ConfirmDialog>
      )}
    </div>
  );
};
