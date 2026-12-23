import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyCondition, DonationDto, DonationStatus, OfferDonationRequest } from '@library/contracts';
import { withSignal } from '../../api/client';
import { donationsApi } from '../../api/engagement';
import { formatDate } from '../../lib/dates';
import { ImportBooksDialog } from '../catalog/ImportBooksDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { CONDITIONS } from '../copy-care/queries';
import { paths } from '../shell/navigation';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { FormField, Select, TextInput } from '../ui/Input';
import { Pill, PillVariant } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const STATUS: Record<DonationStatus, { label: string; color: PillVariant }> = {
  OFFERED: { label: 'Offered', color: 'yellow' },
  ACCEPTED: { label: 'Yes please, bring it in', color: 'blue' },
  RECEIVED: { label: 'In the library', color: 'green' },
  DECLINED: { label: 'Not this time', color: 'neutral' },
};
const EMPTY = { isbn: '', title: '', author: '', condition: CopyCondition.GOOD, message: '', showName: false };

/** Books readers would like to give; staff answer, and add what arrives. */
export const DonationsPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()('CATALOG');
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const key = ['donations', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const [form, setForm] = useState<OfferDonationRequest & typeof EMPTY>(EMPTY);
  const [answering, setAnswering] = useState<{ donation: DonationDto; accept: boolean } | null>(null);
  const [arrived, setArrived] = useState<DonationDto | null>(null);
  const query = useQuery({
    queryKey: [...key, isStaff],
    queryFn: ({ signal }) => withSignal(signal, () => (isStaff ? donationsApi.all : donationsApi.mine)(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const offer = useMutation({
    mutationFn: () => donationsApi.offer(orgId!, libraryId!, form),
    onSuccess: () => {
      setForm(EMPTY);
      showToast('Thank you! The library will let you know.', 'success');
      void refresh();
    },
  });
  const takeBack = useMutation({
    mutationFn: (id: string) => donationsApi.takeBack(orgId!, libraryId!, id),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });

  return (
    <div className="stack-form">
      {!isStaff && (
        <form
          className="card stack-form"
          aria-label="Offer a book"
          onSubmit={(e) => {
            e.preventDefault();
            offer.mutate();
          }}
        >
          <p className="home-empty">Have a book to give? Tell us which one first, and bring it when we say yes.</p>
          <div className="two-fields">
            <FormField label="ISBN" hint="On the back, by the barcode. We look up the rest." htmlFor="donate-isbn">
              <TextInput id="donate-isbn" maxLength={30} inputMode="numeric" value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} />
            </FormField>
            <FormField label="Title" hint="If it has no ISBN" required={!form.isbn} htmlFor="donate-title">
              <TextInput id="donate-title" required={!form.isbn} maxLength={500} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </FormField>
            <FormField label="Author" htmlFor="donate-author">
              <TextInput id="donate-author" maxLength={255} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} />
            </FormField>
            <FormField label="Condition" htmlFor="donate-condition">
              <Select
                id="donate-condition"
                value={form.condition}
                onChange={(e) => setForm({ ...form, condition: e.target.value as CopyCondition })}
                options={[CopyCondition.NEW, CopyCondition.GOOD, CopyCondition.MINOR_WEAR].map((c) => ({ value: c, label: CONDITIONS[c] }))}
              />
            </FormField>
          </div>
          <FormField label="Anything to add?" htmlFor="donate-message">
            <TextInput id="donate-message" maxLength={500} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </FormField>
          <label className="check-row">
            <input type="checkbox" checked={form.showName} onChange={(e) => setForm({ ...form, showName: e.target.checked })} />
            Show my name on the book's page
          </label>
          {offer.isError && (
            <p role="alert" className="form-problem">
              {(offer.error as Error).message}
            </p>
          )}
          <div className="dialog-actions">
            <Button type="submit" variant="primary" disabled={offer.isPending}>
              {offer.isPending ? 'Sending...' : 'Offer this book'}
            </Button>
          </div>
        </form>
      )}
      <SectionStatus query={query} loadingMessage="Loading offers...">
        {(list) =>
          list.length === 0 ? (
            <EmptyState title="No books on offer" description={isStaff ? 'When a reader offers a book, it appears here.' : 'What you offer is listed here, with the answer.'} />
          ) : (
            <ul className="card plain-list">
              {list.map((d) => (
                <li key={d.donationId}>
                  <div>
                    {d.bookId ? <Link to={paths.book(libraryId!, d.bookId)}>{d.title}</Link> : <strong>{d.title}</strong>} <Pill variant={STATUS[d.status].color}>{STATUS[d.status].label}</Pill>{' '}
                    {!!d.alreadyHere && d.status === 'OFFERED' && <Pill>{d.alreadyHere} here already</Pill>}
                    <p>
                      <small>
                        {[d.author, CONDITIONS[d.condition], d.isbn && `ISBN ${d.isbn}`, `${d.donorName ? `${d.donorName}, ` : ''}${formatDate(d.createdAt)}`].filter(Boolean).join(' · ')}
                      </small>
                    </p>
                    {d.message && <p>{d.message}</p>}
                    {d.staffNote && <p>Library: {d.staffNote}</p>}
                  </div>
                  <div className="row-actions">
                    {isStaff && d.status === 'OFFERED' && (
                      <Button size="sm" variant="primary" aria-label={`Accept ${d.title}`} onClick={() => setAnswering({ donation: d, accept: true })}>
                        Accept
                      </Button>
                    )}
                    {isStaff && d.status === 'ACCEPTED' && (
                      <Button size="sm" variant="primary" aria-label={`It's here: ${d.title}`} onClick={() => setArrived(d)}>
                        It's here
                      </Button>
                    )}
                    {isStaff && (d.status === 'OFFERED' || d.status === 'ACCEPTED') && (
                      <Button size="sm" variant="ghost" aria-label={`Decline ${d.title}`} onClick={() => setAnswering({ donation: d, accept: false })}>
                        Decline
                      </Button>
                    )}
                    {!isStaff && (d.status === 'OFFERED' || d.status === 'ACCEPTED') && (
                      <Button size="sm" variant="ghost" disabled={takeBack.isPending} aria-label={`Take back ${d.title}`} onClick={() => takeBack.mutate(d.donationId)}>
                        Take back
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {answering && (
        <PromptDialog
          title={answering.accept ? `Accept "${answering.donation.title}"?` : `Say no to "${answering.donation.title}"`}
          description={answering.accept ? 'The reader is asked to bring it to the desk.' : undefined}
          label={answering.accept ? 'Note for the reader' : 'Why?'}
          hint={answering.accept ? 'Optional' : 'The reader sees this'}
          optional={answering.accept}
          multiline
          confirmLabel={answering.accept ? 'Accept' : 'Decline'}
          onConfirm={async (note) => {
            await donationsApi.decide(orgId!, libraryId!, answering.donation.donationId, answering.accept, note);
            void refresh();
          }}
          onClose={() => setAnswering(null)}
        />
      )}
      {arrived && orgId && libraryId && <ImportBooksDialog isOpen onClose={() => setArrived(null)} orgId={orgId} libraryId={libraryId} suggestion={arrived} />}
    </div>
  );
};
