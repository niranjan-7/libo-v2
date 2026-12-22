import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, withSignal } from '../../api/client';
import { paths } from '../shell/navigation';
import { coverPalette } from '../ui/BookCard';
import { CoverImage } from '../ui/CoverImage';

const DAYS = 30;

/** A shelf of books that came in lately, above the catalog. Nothing when there are none, or when they all are new. */
export const NewArrivals: React.FC<{ orgId: string; libraryId: string; catalogTotal: number }> = ({ orgId, libraryId, catalogTotal }) => {
  const filters = { addedWithinDays: DAYS, sort: 'year', limit: 12 };
  const { data } = useQuery({
    queryKey: ['catalog', orgId, libraryId, filters],
    queryFn: ({ signal }) => withSignal(signal, () => api.catalog.search(orgId, libraryId, filters)),
  });
  if (!data?.items.length || data.total >= catalogTotal) return null;
  return (
    <section className="arrivals" aria-label="New arrivals">
      <h2 className="list-heading">New in the last {DAYS} days</h2>
      <ul tabIndex={0} aria-label="New arrivals, scrolls sideways">
        {data.items.map((b) => (
          <li key={b.bookId}>
            <Link to={paths.book(libraryId, b.bookId)}>
              <span className={`cover-art arrival-cover ${coverPalette(b.categories[0]?.name ?? '')}`} aria-hidden="true">
                <CoverImage src={b.coverUrl} title={b.title} />
              </span>
              <strong>{b.title}</strong>
              <small>{b.authors[0]?.name}</small>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};
