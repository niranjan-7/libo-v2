import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { YearReviewDto } from '@library/contracts';
import { Share2 } from 'lucide-react';
import { withSignal } from '../../api/client';
import { yearReviewApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const books = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;
const monthName = (month: number) => new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));

/** What sharing sends: only this text, and only when the reader presses the button. */
export function shareText(r: YearReviewDto): string {
  return [
    `My ${r.year} in books: ${books(r.books)}.`,
    r.topGenres.length && `Mostly ${r.topGenres.map((g) => g.name).join(', ')}.`,
    r.topAuthors.length && `Top author: ${r.topAuthors[0].name}.`,
    r.longest && `Longest: ${r.longest.title} (${r.longest.pages} pages).`,
    r.favourite && `Favourite: ${r.favourite.title}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export const YearReview: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const [year, setYear] = useState<number>();
  const query = useQuery({
    queryKey: ['reading', orgId, libraryId, 'review', year ?? 'latest'],
    queryFn: ({ signal }) => withSignal(signal, () => yearReviewApi.get(orgId!, libraryId!, year)),
    enabled: !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });
  const share = async (text: string) => {
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        showToast('Copied. Paste it wherever you like.', 'success');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') showToast("It couldn't be shared from this browser.", 'error');
    }
  };

  return (
    <SectionStatus query={query} loadingMessage="Looking back...">
      {(r) =>
        r.years.length === 0 ? (
          <EmptyState title="No year in books yet" description="It appears in December, from the books you returned while keeping your reading history." />
        ) : (
          <div className="stack-form">
            {r.years.length > 1 && (
              <div className="chip-row" role="group" aria-label="Year">
                {r.years.map((y) => (
                  <Chip key={y} active={y === r.year} aria-pressed={y === r.year} onClick={() => setYear(y)}>
                    {y}
                  </Chip>
                ))}
              </div>
            )}
            <section className="card year-review" aria-label={`Your ${r.year} in books`}>
              <h2>Your {r.year} in books</h2>
              <p className="year-review-count">
                <strong>{r.books}</strong> {r.books === 1 ? 'book' : 'books'}
              </p>
              <dl>
                <Top title="Genres" items={r.topGenres} />
                <Top title="Authors" items={r.topAuthors} />
                {r.longest && (
                  <div>
                    <dt>Longest book</dt>
                    <dd>
                      <Link to={paths.book(libraryId!, r.longest.bookId)}>{r.longest.title}</Link>, {r.longest.pages} pages
                    </dd>
                  </div>
                )}
                {r.favourite && (
                  <div>
                    <dt>Favourite, by your own reviews</dt>
                    <dd>
                      <Link to={paths.book(libraryId!, r.favourite.bookId)}>{r.favourite.title}</Link>, {r.favourite.rating} of 5
                    </dd>
                  </div>
                )}
                {r.busiestMonth && (
                  <div>
                    <dt>Busiest month</dt>
                    <dd>
                      {monthName(r.busiestMonth.month)}, {books(r.busiestMonth.books)}
                    </dd>
                  </div>
                )}
              </dl>
              <div className="row-actions">
                <Button size="sm" iconLeft={<Share2 size={14} />} onClick={() => void share(shareText(r))}>
                  Share
                </Button>
              </div>
              <small className="home-empty">Only you can see this page. Sharing sends the few lines above as text, nothing else.</small>
            </section>
          </div>
        )
      }
    </SectionStatus>
  );
};

const Top: React.FC<{ title: string; items: { name: string; books: number }[] }> = ({ title, items }) =>
  items.length === 0 ? null : (
    <div>
      <dt>{title}</dt>
      {items.map((i) => (
        <dd key={i.name}>
          {i.name} <small>{books(i.books)}</small>
        </dd>
      ))}
    </div>
  );
