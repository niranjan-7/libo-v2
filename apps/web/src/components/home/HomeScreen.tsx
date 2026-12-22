import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LoanDto, ReservationDto, ReservationStatus } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate, formatDateTime, localDay } from '../../lib/dates';
import { queueText } from '../circulation/holdWait';
import { useMyCirculation } from '../circulation/useMyCirculation';
import { OpeningHoursLine } from '../opening-hours/OpeningHoursLine';
import { BookRow } from '../reading/BookRow';
import { useWishlist } from '../reading/useWishlist';
import { shelfText } from '../reading/WishlistScreen';
import { paths } from '../shell/navigation';
import { SeatsLine } from '../seats/SeatsLine';
import { SectionStatus } from '../ui/SectionStatus';

const DUE_SOON_DAYS = 7;
const NEW_FOR_DAYS = 30;
const PER_SECTION = 4;

/** "Overdue since…", "Due today", "Due tomorrow" or "Due in 5 days", by the library's calendar. */
export function dueText(dueAt: string, now = new Date()): { text: string; tone: 'bad' | 'warn' | '' } {
  if (new Date(dueAt) < now) return { text: `Overdue since ${formatDate(dueAt)}`, tone: 'bad' };
  const days = Math.round((Date.parse(localDay(dueAt)) - Date.parse(localDay(now))) / 86_400_000);
  if (days === 0) return { text: 'Due today', tone: 'warn' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'warn' };
  return { text: `Due in ${days} days`, tone: '' };
}

const Section: React.FC<{ title: string; more: string; to: string; children: React.ReactNode }> = ({ title, more, to, children }) => (
  <section aria-label={title} className="home-section">
    <div className="home-section-head">
      <h2>{title}</h2>
      <Link to={to}>{more}</Link>
    </div>
    {children}
  </section>
);

/** Where readers land: what needs doing, then what there is to read. Everything links to where it's handled. */
export const HomeScreen: React.FC = () => {
  const { user, currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const circulation = useMyCirculation();
  const wishlist = useWishlist();
  const arrivalFilters = { addedWithinDays: NEW_FOR_DAYS, sort: 'year', limit: 8 };
  const arrivals = useQuery({
    // Starts like the catalog's key, so whatever refreshes the catalog refreshes this.
    queryKey: ['catalog', orgId, libraryId, arrivalFilters],
    queryFn: ({ signal }) => withSignal(signal, () => api.catalog.search(orgId!, libraryId!, arrivalFilters)),
    enabled: !!orgId && !!libraryId,
  });
  if (!libraryId) return null;

  const myLoans = paths.librarySection(libraryId, 'my-loans');
  const wantToRead = paths.librarySection(libraryId, 'want-to-read');
  const catalog = paths.librarySection(libraryId, 'catalog');
  const onShelf = (wishlist.query.data ?? []).filter((i) => i.availableCopies > 0 && !i.mine);
  const firstName = user?.displayName?.split(' ')[0];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{firstName ? `Hello, ${firstName}` : 'Hello'}</h1>
          <p>{currentLibrary.name}</p>
          <OpeningHoursLine />
          <SeatsLine />
        </div>
      </div>

      <div className="home-grid">
        <Section title="Your loans" more="All loans and holds" to={myLoans}>
          <SectionStatus query={circulation} loadingMessage="Loading your loans...">
            {({ activeLoans, reservations }) => (
              <YourLoans loans={activeLoans} holds={reservations} myLoans={myLoans} />
            )}
          </SectionStatus>
        </Section>

        <Section title="On the shelf from your list" more="Want to read" to={wantToRead}>
          <SectionStatus query={wishlist.query} loadingMessage="Loading your list...">
            {(items) =>
              onShelf.length > 0 ? (
                <ul className="book-rows card">
                  {onShelf.slice(0, PER_SECTION).map((item) => (
                    <BookRow key={item.bookId} to={paths.book(libraryId, item.bookId)} {...item}>
                      <span className="book-row-meta good">{shelfText(item)}</span>
                    </BookRow>
                  ))}
                </ul>
              ) : (
                <p className="card home-empty">
                  {items.length > 0
                    ? "None of the books on your list are on the shelf right now. We'll tell you when one is back."
                    : 'Tap the heart on any book to start a want-to-read list.'}
                </p>
              )
            }
          </SectionStatus>
        </Section>
      </div>

      <Section title="New arrivals" more="Whole catalog" to={catalog}>
        <SectionStatus query={arrivals} loadingMessage="Loading new arrivals...">
          {({ items }) =>
            items.length > 0 ? (
              <ul className="book-rows card two-up">
                {items.map((b) => (
                  <BookRow
                    key={b.bookId}
                    to={paths.book(libraryId, b.bookId)}
                    title={b.title}
                    authorName={b.authors[0]?.name}
                    categoryName={b.categories[0]?.name}
                    coverUrl={b.coverUrl}
                  >
                    <span className={`book-row-meta ${b.availableCopies > 0 ? 'good' : ''}`}>{shelfText(b)}</span>
                  </BookRow>
                ))}
              </ul>
            ) : (
              <p className="card home-empty">No new books in the last {NEW_FOR_DAYS} days.</p>
            )
          }
        </SectionStatus>
      </Section>
    </div>
  );
};

const YourLoans: React.FC<{ loans: LoanDto[]; holds: ReservationDto[]; myLoans: string }> = ({ loans, holds, myLoans }) => {
  const ready = holds.filter((h) => h.status === ReservationStatus.READY_FOR_PICKUP);
  const waiting = holds.filter((h) => h.status === ReservationStatus.WAITLISTED || h.status === ReservationStatus.ALLOCATED);
  const byDue = [...loans].sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const soon = byDue.filter((l) => new Date(l.dueAt).getTime() < Date.now() + DUE_SOON_DAYS * 86_400_000);

  if (loans.length === 0 && ready.length === 0 && waiting.length === 0) {
    return <p className="card home-empty">You have no books out and no holds.</p>;
  }
  return (
    <div className="card home-loans">
      <ul className="book-rows">
        {ready.map((h) => (
          <BookRow key={h.reservationId} to={myLoans} title={h.bookTitle} authorName={h.authorName}>
            <span className="book-row-meta good">
              Ready to collect{h.pickupLocationName ? ` from ${h.pickupLocationName}` : ''}
              {h.pickupDeadlineAt && `, by ${formatDateTime(h.pickupDeadlineAt)}`}
            </span>
          </BookRow>
        ))}
        {soon.map((l) => {
          const due = dueText(l.dueAt);
          return (
            <BookRow key={l.loanId} to={myLoans} title={l.bookTitle} authorName={l.authorName}>
              <span className={`book-row-meta ${due.tone}`}>{due.text}</span>
            </BookRow>
          );
        })}
        {waiting.slice(0, PER_SECTION).map((h) => (
          <BookRow key={h.reservationId} to={myLoans} title={h.bookTitle} authorName={h.authorName}>
            <span className="book-row-meta">{queueText(h) ?? 'A copy is being set aside for you'}</span>
          </BookRow>
        ))}
      </ul>
      {soon.length === 0 && byDue.length > 0 && (
        <p className="home-note">
          {byDue.length === 1 ? 'Your loan is' : `The first of your ${byDue.length} loans is`} due {formatDate(byDue[0].dueAt)}.
        </p>
      )}
    </div>
  );
};
