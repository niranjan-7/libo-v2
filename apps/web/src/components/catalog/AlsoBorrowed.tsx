import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, withSignal } from '../../api/client';
import { paths } from '../shell/navigation';
import { coverPalette } from '../ui/BookCard';
import { CoverImage } from '../ui/CoverImage';

interface AlsoBorrowedProps {
  orgId: string;
  libraryId: string;
  bookId: string;
}

/**
 * "Readers also borrowed": other books the same readers borrowed here. Hidden
 * until there's something to show, and when it can't load (it's extra, not
 * something the page needs).
 */
export const AlsoBorrowed: React.FC<AlsoBorrowedProps> = ({ orgId, libraryId, bookId }) => {
  const query = useQuery({
    queryKey: ['also-borrowed', orgId, libraryId, bookId],
    queryFn: ({ signal }) => withSignal(signal, () => api.catalog.getAlsoBorrowed(orgId, libraryId, bookId)),
    staleTime: 10 * 60_000,
    retry: false,
  });

  const items = query.data?.items ?? [];
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="also-borrowed-heading" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div>
        <h2 id="also-borrowed-heading" style={{ fontFamily: 'var(--font-heading)', fontSize: '20px', margin: '0 0 4px 0' }}>
          Readers also borrowed
        </h2>
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
          Other books borrowed by readers of this one at this library.
        </p>
      </div>
      <div className="also-borrowed-grid">
        {items.map((b) => (
          <Link key={b.bookId} to={paths.book(libraryId, b.bookId)} className="also-borrowed-tile">
            <div className={`cover-art ${coverPalette(b.categoryName ?? '')}`} aria-hidden="true">
              <strong>{b.title}</strong>
              <CoverImage src={b.coverUrl} title={b.title} />
            </div>
            <div>
              <div className="also-borrowed-title">{b.title}</div>
              {b.authorName && <div className="also-borrowed-meta">{b.authorName}</div>}
              <div
                className="also-borrowed-meta"
                style={b.availableCopies > 0 ? { color: 'var(--success-text)', fontWeight: 600 } : undefined}
              >
                {b.availableCopies > 0 ? `${b.availableCopies} on the shelf` : 'All copies out'}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};
