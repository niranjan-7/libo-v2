import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PurchaseSuggestionDto, SuggestionStatus } from '@library/contracts';
import { ThumbsUp } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { ImportBooksDialog } from '../catalog/ImportBooksDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { Tip } from '../preferences/Tip';
import { paths } from '../shell/navigation';
import { useCan } from '../shell/useCan';
import { DonationsPanel } from './DonationsPanel';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Textarea, TextInput } from '../ui/Input';
import { Pill, PillVariant } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const STATUSES: Record<SuggestionStatus, { label: string; color: PillVariant }> = {
  OPEN: { label: 'Waiting', color: 'yellow' },
  ORDERED: { label: 'On order', color: 'blue' },
  RECEIVED: { label: 'In the library', color: 'green' },
  DECLINED: { label: 'Not this time', color: 'neutral' },
};

/** Readers ask for books the library doesn't have and vote on each other's; staff decide and add what arrives. */
export const SuggestionsScreen: React.FC = () => {
  const isStaff = useCan()('CATALOG');
  const { orgId, libraryId } = useDeskIds();
  const [params, setParams] = useSearchParams();
  const giving = params.get('show') === 'donations';
  const show = params.get('show') === 'closed' ? 'closed' : 'open';
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ['suggestions', orgId, libraryId];
  const query = useQuery({
    queryKey: [...queryKey, show],
    queryFn: ({ signal }) => withSignal(signal, () => api.suggestions.list(orgId!, libraryId!, show)),
    enabled: !!orgId && !!libraryId && !giving,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey });

  const [approving, setApproving] = useState<PurchaseSuggestionDto | null>(null);
  const [declining, setDeclining] = useState<PurchaseSuggestionDto | null>(null);
  const [arrived, setArrived] = useState<PurchaseSuggestionDto | null>(null);
  const vote = useMutation({
    mutationFn: async (s: PurchaseSuggestionDto) => {
      await (s.voted ? api.suggestions.unvote : api.suggestions.vote)(orgId!, libraryId!, s.suggestionId);
    },
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  const decide = async (s: PurchaseSuggestionDto, decision: 'APPROVE' | 'DECLINE', note: string) => {
    await api.suggestions.decide(orgId!, libraryId!, s.suggestionId, { decision, note: note || undefined });
    showToast(decision === 'APPROVE' ? `"${s.title}" is on order.` : 'Declined, and everyone who asked is told.', 'success');
    refresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-head">
        <div>
          <h1>Book Suggestions</h1>
          <p>Ask for a book the library doesn't have, vote for one that others would like too, or give one.</p>
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <Button size="sm" variant={giving ? 'secondary' : 'primary'} aria-pressed={!giving} onClick={() => setParams({}, { replace: true })}>
          Ask for a book
        </Button>
        <Button size="sm" variant={giving ? 'primary' : 'secondary'} aria-pressed={giving} onClick={() => setParams({ show: 'donations' }, { replace: true })}>
          {isStaff ? 'Books on offer' : 'Give a book'}
        </Button>
      </div>
      {giving ? <DonationsPanel /> : <>

      <SuggestForm orgId={orgId} libraryId={libraryId} initialTitle={params.get('title') ?? ''} onSaved={refresh} />

      <div style={{ display: 'flex', gap: '8px' }}>
        {(['open', 'closed'] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={show === s ? 'primary' : 'ghost'}
            aria-pressed={show === s}
            onClick={() => setParams(s === 'open' ? {} : { show: s }, { replace: true })}
          >
            {s === 'open' ? 'Waiting and on order' : isStaff ? 'Closed' : 'Your closed ones'}
          </Button>
        ))}
      </div>

      <SectionStatus query={query} loadingMessage="Loading suggestions...">
        {(items) =>
          items.length === 0 ? (
            <><EmptyState
              title={show === 'open' ? 'No suggestions yet' : 'Nothing here yet'}
              description={show === 'open' ? 'Be the first to ask for a book.' : 'Suggestions the library has decided on end up here.'}
            />
<Tip>Have the book already? You can give it to the library under “Give a book”.</Tip></>
          ) : (
            <Card style={{ padding: '4px 20px' }}>
              <ul className="suggestion-list">
                {items.map((s) => (
                  <li key={s.suggestionId}>
                    <button
                      type="button"
                      className={`vote-button ${s.voted ? 'on' : ''}`}
                      aria-pressed={s.voted}
                      aria-label={`${s.voted ? 'Take back your vote for' : 'Vote for'} ${s.title}, ${s.votes} ${s.votes === 1 ? 'vote' : 'votes'}`}
                      disabled={vote.isPending || show === 'closed' || (s.voted && s.status !== 'OPEN')}
                      onClick={() => vote.mutate(s)}
                    >
                      <ThumbsUp size={15} aria-hidden="true" />
                      {s.votes}
                    </button>
                    <div style={{ flex: '1 1 260px', minWidth: 0, overflowWrap: 'anywhere' }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {s.bookId && libraryId ? <Link to={paths.book(libraryId, s.bookId)}>{s.title}</Link> : <strong>{s.title}</strong>}
                        <Pill variant={STATUSES[s.status].color}>{STATUSES[s.status].label}</Pill>
                      </div>
                      <div className="care-note">
                        {[
                          s.author,
                          s.isbn && `ISBN ${s.isbn}`,
                          `${s.suggestedByName ? `${s.suggestedByName}, ` : ''}${formatDate(s.createdAt)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {s.reason && <div style={{ fontSize: '13px', marginTop: '4px' }}>{s.reason}</div>}
                      {s.decisionNote && <div style={{ fontSize: '13px', marginTop: '4px' }}>Library: {s.decisionNote}</div>}
                    </div>
                    {isStaff && show === 'open' && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {s.status === 'OPEN' ? (
                          <Button size="sm" variant="primary" onClick={() => setApproving(s)}>
                            Approve
                          </Button>
                        ) : (
                          <Button size="sm" variant="primary" onClick={() => setArrived(s)}>
                            It's here
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setDeclining(s)}>
                          {s.status === 'OPEN' ? 'Decline' : 'Cancel order'}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )
        }
      </SectionStatus>
      </>}

      {approving && (
        <PromptDialog
          title={`Order "${approving.title}"?`}
          description="It moves to the order list, and everyone who asked is told."
          label="Note for the readers"
          hint="Optional"
          optional
          confirmLabel="Approve"
          onConfirm={(note) => decide(approving, 'APPROVE', note)}
          onClose={() => setApproving(null)}
        />
      )}
      {declining && (
        <PromptDialog
          title={`Say no to "${declining.title}"`}
          label="Why?"
          hint="Everyone who asked for it sees this"
          multiline
          confirmLabel={declining.status === 'OPEN' ? 'Decline' : 'Cancel order'}
          onConfirm={(note) => decide(declining, 'DECLINE', note)}
          onClose={() => setDeclining(null)}
        />
      )}
      {arrived && orgId && libraryId && (
        <ImportBooksDialog isOpen onClose={() => setArrived(null)} orgId={orgId} libraryId={libraryId} suggestion={arrived} />
      )}
    </div>
  );
};

const EMPTY = { title: '', author: '', isbn: '', reason: '' };

const SuggestForm: React.FC<{ orgId?: string; libraryId?: string; initialTitle: string; onSaved: () => void }> = ({
  orgId,
  libraryId,
  initialTitle,
  onSaved,
}) => {
  const { showToast } = useToast();
  const [form, setForm] = useState({ ...EMPTY, title: initialTitle });
  const field = (name: keyof typeof EMPTY, maxLength: number) => ({
    id: `suggest-${name}`,
    value: form[name],
    maxLength,
    onChange: (e: { target: { value: string } }) => setForm((prev) => ({ ...prev, [name]: e.target.value })),
  });
  const save = useMutation({
    mutationFn: () => api.suggestions.create(orgId!, libraryId!, form),
    onSuccess: ({ suggestion, alreadySuggested }) => {
      setForm(EMPTY);
      showToast(
        alreadySuggested
          ? `"${suggestion.title}" was already suggested, so we added your vote.`
          : `Thanks! "${suggestion.title}" is on the list.`,
        'success',
      );
      onSaved();
    },
  });
  return (
    <Card style={{ padding: '20px' }}>
      <form
        aria-label="Suggest a book"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: '12px' }}>
          <FormField label="Title" htmlFor="suggest-title">
            <TextInput {...field('title', 500)} />
          </FormField>
          <FormField label="Author" htmlFor="suggest-author">
            <TextInput {...field('author', 255)} />
          </FormField>
          <FormField label="ISBN" hint="Enough on its own: we look up the title" htmlFor="suggest-isbn">
            <TextInput {...field('isbn', 30)} />
          </FormField>
        </div>
        <FormField label="Why this book?" hint="Optional. Only library staff see this." htmlFor="suggest-reason">
          <Textarea {...field('reason', 500)} rows={2} />
        </FormField>
        {save.isError && (
          <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
            {(save.error as Error).message}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="submit" variant="primary" disabled={save.isPending || (!form.title.trim() && !form.isbn.trim())}>
            {save.isPending ? 'Sending...' : 'Suggest book'}
          </Button>
        </div>
      </form>
    </Card>
  );
};
