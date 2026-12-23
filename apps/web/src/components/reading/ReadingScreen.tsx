import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Target } from 'lucide-react';
import { ReadingHistoryItemDto, ReadingYearDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate, formatMonth } from '../../lib/dates';
import { Tip } from '../preferences/Tip';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Dialog } from '../ui/Dialog';
import { Chip } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { Tabs } from '../ui/Tabs';
import { BookRow } from './BookRow';
import { NotesPanel } from './NotesPanel';
import { YearReview } from './YearReview';

const books = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;

/** Consecutive items returned in the same month, in the order given. */
function byMonth(items: ReadingHistoryItemDto[]) {
  const months: { month: string; items: ReadingHistoryItemDto[] }[] = [];
  for (const item of items) {
    const month = formatMonth(item.returnedAt);
    const last = months[months.length - 1];
    if (last?.month === month) last.items.push(item);
    else months.push({ month, items: [item] });
  }
  return months;
}

const VIEWS = [
  { id: 'history', label: 'History' },
  { id: 'notes', label: 'Quotes and notes' },
  { id: 'review', label: 'Year in books' },
];

/** The reader's own history and yearly goal, built from the books they've returned. */
export const ReadingScreen: React.FC = () => {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const [year, setYear] = useState<number>();
  const [confirmClear, setConfirmClear] = useState(false);
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v.id === params.get('view'))?.id ?? 'history';

  const key = ['reading', orgId, libraryId];
  const query = useQuery({
    queryKey: [...key, year ?? 'now'],
    queryFn: ({ signal }) => withSignal(signal, () => api.reading.getYear(orgId!, libraryId!, year)),
    enabled: !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });

  // Every change answers with this year's page.
  const change = useMutation({
    mutationFn: ({ run }: { run: () => Promise<ReadingYearDto>; done: string }) => run(),
    onSuccess: (fresh, { done }) => {
      setYear(undefined);
      setConfirmClear(false);
      queryClient.setQueryData([...key, 'now'], fresh);
      queryClient.invalidateQueries({ queryKey: key });
      showToast(done, 'success');
    },
    onError: (err: Error) => showToast(err.message || "That couldn't be saved", 'error'),
  });
  const download = useMutation({
    mutationFn: () => api.reading.download(orgId!, libraryId!),
    onSuccess: (name) => showToast(`Saved ${name}`, 'success'),
    onError: (err: Error) => showToast(err.message || "Your history couldn't be downloaded", 'error'),
  });
  if (!orgId || !libraryId) return null;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Reading</h1>
          <p>Books you've borrowed and returned. Only you can see this page.</p>
        </div>
        {view === 'history' && query.data?.keepHistory && (
          <div className="head-actions">
            <Button iconLeft={<Download size={15} />} isLoading={download.isPending} onClick={() => download.mutate()}>
              Download history
            </Button>
          </div>
        )}
      </div>

      <Tabs tabs={VIEWS} activeTab={view} onChange={(id) => setParams(id === 'history' ? {} : { view: id }, { replace: true })} />
      {view === 'notes' && <NotesPanel />}
      {view === 'review' && <YearReview />}
      {view === 'history' && (
      <SectionStatus query={query} loadingMessage="Loading your reading...">
        {(data) => (
          <div className="stack">
            {data.keepHistory && (
              <>
                {data.year === data.currentYear && (
                  <GoalCard
                    data={data}
                    saving={change.isPending}
                    onSave={(target) =>
                      change.mutate({
                        run: () => api.reading.setGoal(orgId, libraryId, target),
                        done: target === null ? 'Goal removed' : `Goal set: ${books(target)} in ${data.year}`,
                      })
                    }
                  />
                )}

                {data.years.length > 1 && (
                  <div className="chip-row" role="group" aria-label="Year">
                    {data.years.map((y) => (
                      <Chip key={y} active={y === data.year} aria-pressed={y === data.year} onClick={() => setYear(y)}>
                        {y}
                      </Chip>
                    ))}
                  </div>
                )}

                {data.items.length === 0 ? (
                  <><EmptyState
                    title={`No books returned in ${data.year}`}
                    description="A book shows up here once you've returned it."
                  />
<Tip>Set a goal for the year, and keep quotes and notes from the books you read.</Tip></>
                ) : (
                  <>
                    <Card title={`${books(data.booksFinished)} in ${data.year}`} subtitle="By genre">
                      <ul className="genre-bars">
                        {data.genres.map((g) => (
                          <li key={g.name}>
                            <span>{g.name}</span>
                            <span className="genre-track" aria-hidden="true">
                              <span style={{ width: `${(100 * g.books) / data.genres[0].books}%` }} />
                            </span>
                            <span>{g.books}</span>
                          </li>
                        ))}
                      </ul>
                    </Card>

                    {byMonth(data.items).map(({ month, items }) => (
                      <section key={month} aria-label={month}>
                        <h2 className="list-heading">{month}</h2>
                        <ul className="book-rows card">
                          {items.map((item) => (
                            <BookRow key={item.loanId} to={paths.book(libraryId, item.bookId)} {...item}>
                              <span className="book-row-meta">
                                {formatDate(item.checkedOutAt)} to {formatDate(item.returnedAt)} · {item.libraryName}
                              </span>
                            </BookRow>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </>
                )}
              </>
            )}

            <Card title="Your history, your choice">
              <Switch
                label="Keep my reading history"
                description={
                  data.keepHistory
                    ? 'Turn this off to hide your history. Books you return while it is off are never added.'
                    : 'Your history is off. Turn it on to see past books, and to set a goal.'
                }
                checked={data.keepHistory}
                disabled={change.isPending}
                onChange={(on) =>
                  change.mutate({
                    run: () => api.reading.setKeepHistory(orgId, libraryId, on),
                    done: `Reading history is ${on ? 'on' : 'off'}`,
                  })
                }
              />
              <p className="fine-print">
                The library keeps its own record of each loan. If you turn your history off or clear it, your name is
                removed from those loans some time after the book is returned, once any fines on them are paid: two years,
                unless your library chose otherwise.
              </p>
              {data.keepHistory && (
                <Button size="sm" onClick={() => setConfirmClear(true)}>
                  Clear my history
                </Button>
              )}
            </Card>
          </div>
        )}
      </SectionStatus>
      )}

      <Dialog
        isOpen={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Clear your reading history?"
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmClear(false)} disabled={change.isPending}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={change.isPending}
              onClick={() =>
                change.mutate({ run: () => api.reading.clearHistory(orgId, libraryId), done: 'Your reading history is cleared' })
              }
            >
              Clear history
            </Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          Every book you've returned so far, at every library in this organization, is taken off this page for good. Your
          goal stays, but counts from zero.
        </p>
      </Dialog>
    </div>
  );
};

const GoalCard: React.FC<{ data: ReadingYearDto; saving: boolean; onSave: (target: number | null) => void }> = ({
  data: { goal, year },
  saving,
  onSave,
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const target = Number(draft);
  const valid = Number.isInteger(target) && target >= 1 && target <= 1000;

  if (draft !== null) {
    return (
      <Card title={`Reading goal for ${year}`}>
        <form
          className="goal-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onSave(target);
            setDraft(null);
          }}
        >
          <label htmlFor="goal-target">Books to read this year</label>
          <input
            id="goal-target"
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={!valid || saving}>
            Save goal
          </Button>
          <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </form>
      </Card>
    );
  }

  if (!goal) {
    return (
      <Card title={`Reading goal for ${year}`} subtitle="Pick a number of books, and each one you return counts towards it.">
        <Button variant="primary" iconLeft={<Target size={15} />} onClick={() => setDraft('12')} style={{ marginTop: '12px' }}>
          Set a goal
        </Button>
      </Card>
    );
  }

  const left = goal.target - goal.finished;
  return (
    <Card
      title={`${goal.finished} of ${books(goal.target)} in ${year}`}
      subtitle={left > 0 ? `${left} to go` : 'You reached your goal!'}
      headerAction={
        <div style={{ display: 'flex', gap: '6px' }}>
          <Button size="sm" onClick={() => setDraft(String(goal.target))} disabled={saving}>
            Change
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onSave(null)} disabled={saving}>
            Remove
          </Button>
        </div>
      }
    >
      <progress className="goal-progress" aria-label="Progress towards your goal" max={goal.target} value={Math.min(goal.finished, goal.target)} />
    </Card>
  );
};
