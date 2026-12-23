import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Audience, CategoryDto, ChallengeDto, SaveChallengeRequest } from '@library/contracts';
import { Plus } from 'lucide-react';
import { withSignal } from '../../api/client';
import { challengesApi } from '../../api/community';
import { formatDate } from '../../lib/dates';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { Tip } from '../preferences/Tip';
import { useDeskIds } from '../circulation/desk/queries';
import { AUDIENCE_LABEL, AUDIENCE_OPTIONS } from '../events/eventText';
import { paths } from '../shell/navigation';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, Textarea, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

const books = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;

function goalText(c: ChallengeDto): string {
  const which = [c.categoryName && `in ${c.categoryName}`, c.audience && `for ${AUDIENCE_LABEL[c.audience].toLowerCase()}`].filter(Boolean).join(', ');
  return `${books(c.targetBooks)}${which ? ` ${which}` : ''}, ${formatDate(c.startsOn)} to ${formatDate(c.endsOn)}`;
}

/** Reading challenges with everyone's own progress; staff make and change them. */
export const ChallengesPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<ChallengeDto | 'new' | null>(null);
  const [removing, setRemoving] = useState<ChallengeDto | null>(null);
  const key = ['challenges', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => challengesApi.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const showName = useMutation({
    mutationFn: ({ id, show }: { id: string; show: boolean }) => challengesApi.showMyName(orgId!, libraryId!, id, show),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });

  return (
    <div className="stack-form">
      {isStaff && (
        <div>
          <Button variant="primary" size="sm" iconLeft={<Plus size={14} />} onClick={() => setEditing('new')}>
            Add a challenge
          </Button>
        </div>
      )}
      <SectionStatus query={query} loadingMessage="Loading challenges...">
        {({ challenges, today, keepHistory, mayShowName, categories }) => (
          <div className="stack-form">
            {!keepHistory && challenges.length > 0 && (
              <p className="home-empty">
                Your reading history is off, so books you return don't count. You can turn it on under{' '}
                <Link to={paths.librarySection(libraryId!, 'reading')}>My Reading</Link>.
              </p>
            )}
            {challenges.length === 0 ? (
              <><EmptyState title="No challenges right now" description="When the library starts one, the books you return count by themselves." />
<Tip>Finishing a challenge earns a badge. Books only count while you keep your reading history.</Tip></>
            ) : (
              challenges.map((c) => {
                const state = c.endsOn < today ? 'ended' : c.startsOn > today ? 'coming' : 'open';
                return (
                  <section key={c.challengeId} className="card challenge" aria-label={c.title}>
                    <div className="card-title-row">
                      <div>
                        <h2>{c.title}</h2>
                        <small>{goalText(c)}</small>
                      </div>
                      {state !== 'open' && <Pill>{state === 'ended' ? 'Ended' : 'Starts soon'}</Pill>}
                      {isStaff && (
                        <span className="row-actions">
                          <Button size="sm" variant="ghost" aria-label={`Edit ${c.title}`} onClick={() => setEditing(c)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" aria-label={`Remove ${c.title}`} onClick={() => setRemoving(c)}>
                            Remove
                          </Button>
                        </span>
                      )}
                    </div>
                    {c.description && <p className="challenge-about">{c.description}</p>}
                    {state !== 'coming' &&
                      c.progress.map((p, i) => {
                        const who = i === 0 ? 'You' : p.name;
                        return (
                          <div key={p.userId}>
                            <p className="challenge-line">
                              <span>
                                {who}: {p.books} of {books(c.targetBooks)}
                              </span>
                              {p.completedAt && <Pill variant="green">Finished {formatDate(p.completedAt)}</Pill>}
                            </p>
                            <progress className="goal-progress" aria-label={`${who}: progress in ${c.title}`} max={c.targetBooks} value={Math.min(p.books, c.targetBooks)} />
                          </div>
                        );
                      })}
                    <small className="home-empty">
                      {c.finishers === 0 ? 'Nobody has finished yet.' : `${c.finishers} ${c.finishers === 1 ? 'reader has' : 'readers have'} finished.`} Finishing earns a badge.
                    </small>
                    {c.leaders && (
                      <div>
                        {c.leaders.length > 0 && (
                          <ol className="challenge-leaders" aria-label={`Leaderboard of ${c.title}`}>
                            {c.leaders.map((l, i) => (
                              <li key={i}>
                                {l.name} <span>{books(l.books)}</span>
                              </li>
                            ))}
                          </ol>
                        )}
                        {mayShowName && (
                          <Switch
                            label="Show my name on the leaderboard"
                            description="Other members see your name and how many books you read."
                            aria-label={`Show my name on the leaderboard of ${c.title}`}
                            checked={c.showMyName}
                            disabled={showName.isPending}
                            onChange={(show) => showName.mutate({ id: c.challengeId, show })}
                          />
                        )}
                      </div>
                    )}
                  </section>
                );
              })
            )}
            {editing && (
              <ChallengeDialog
                challenge={editing === 'new' ? null : editing}
                today={today}
                categories={categories}
                onClose={() => setEditing(null)}
                onSaved={() => {
                  setEditing(null);
                  void refresh();
                }}
              />
            )}
          </div>
        )}
      </SectionStatus>
      {removing && (
        <ConfirmDialog
          danger
          title={`Remove "${removing.title}"?`}
          description="Everyone's progress goes with it. Badges already earned stay. This can't be undone."
          confirmLabel="Remove the challenge"
          onConfirm={async () => {
            await challengesApi.remove(orgId!, libraryId!, removing.challengeId);
            setRemoving(null);
            void refresh();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
};

const ChallengeDialog: React.FC<{
  challenge: ChallengeDto | null;
  today: string;
  categories: CategoryDto[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ challenge, today, categories, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [form, setForm] = useState<SaveChallengeRequest>({
    title: challenge?.title ?? '',
    description: challenge?.description ?? '',
    targetBooks: challenge?.targetBooks ?? 10,
    startsOn: challenge?.startsOn ?? today,
    endsOn: challenge?.endsOn ?? '',
    categoryId: challenge?.categoryId ?? null,
    audience: challenge?.audience ?? null,
    leaderboard: challenge?.leaderboard ?? false,
  });
  const set = (change: Partial<SaveChallengeRequest>) => setForm({ ...form, ...change });
  const save = useMutation({
    mutationFn: async () => {
      await (challenge ? challengesApi.update(orgId!, libraryId!, challenge.challengeId, form) : challengesApi.create(orgId!, libraryId!, form));
    },
    onSuccess: onSaved,
  });
  return (
    <Dialog isOpen onClose={onClose} title={challenge ? 'Edit challenge' : 'Add a challenge'} description="Books readers return in this time count by themselves, once per title.">
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormField label="Name" required htmlFor="challenge-title">
          <TextInput id="challenge-title" required maxLength={150} placeholder="Summer reading" value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </FormField>
        <FormField label="About" htmlFor="challenge-about">
          <Textarea id="challenge-about" rows={2} maxLength={2000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </FormField>
        <div className="two-fields">
          <FormField label="Books to read" required htmlFor="challenge-target">
            <TextInput
              id="challenge-target"
              type="number"
              required
              min={1}
              max={1000}
              value={form.targetBooks || ''}
              onChange={(e) => set({ targetBooks: Number(e.target.value) })}
            />
          </FormField>
          <FormField label="First day" required htmlFor="challenge-from">
            <TextInput id="challenge-from" type="date" required value={form.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />
          </FormField>
          <FormField label="Last day" required htmlFor="challenge-to">
            <TextInput id="challenge-to" type="date" required min={form.startsOn} value={form.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
          </FormField>
        </div>
        <div className="two-fields">
          <FormField label="Only this category" htmlFor="challenge-category">
            <Select
              id="challenge-category"
              value={form.categoryId ?? ''}
              onChange={(e) => set({ categoryId: e.target.value || null })}
              options={[{ value: '', label: 'Any' }, ...categories.map((c) => ({ value: c.categoryId, label: c.name }))]}
            />
          </FormField>
          <FormField label="Only books for" htmlFor="challenge-audience">
            <Select
              id="challenge-audience"
              value={form.audience ?? ''}
              onChange={(e) => set({ audience: (e.target.value || null) as Audience | null })}
              options={AUDIENCE_OPTIONS}
            />
          </FormField>
        </div>
        <Switch
          label="Leaderboard"
          description="Shows the ten readers with the most books, only those who choose to be on it."
          checked={form.leaderboard}
          onChange={(leaderboard) => set({ leaderboard })}
        />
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
