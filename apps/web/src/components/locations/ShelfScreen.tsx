import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShelfPageDto } from '@library/contracts';
import { withSignal } from '../../api/client';
import { shelvesApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';
import { BookRow } from '../reading/BookRow';
import { paths } from '../shell/navigation';
import { PageHead } from '../ui/PageHead';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';

type ShelfBook = ShelfPageDto['books'][number];

function standing({ available, onLoan, referenceOnly }: ShelfBook): { text: string; good: boolean } {
  if (available === 0) return { text: `On loan or set aside${onLoan > 1 ? ` (${onLoan} copies)` : ''}`, good: false };
  const here = `${available} here`;
  if (referenceOnly === available) return { text: `${here}, to read in the library`, good: true };
  return { text: onLoan > 0 ? `${here}, ${onLoan} on loan` : here, good: true };
}

/** What a shelf's QR label opens: which books belong here. */
export const ShelfScreen: React.FC<{ shelfId: string }> = ({ shelfId }) => {
  const { orgId, libraryId } = useDeskIds();
  const query = useQuery({
    queryKey: ['shelf', orgId, libraryId, shelfId],
    queryFn: ({ signal }) => withSignal(signal, () => shelvesApi.get(orgId!, libraryId!, shelfId)),
    enabled: !!orgId && !!libraryId,
  });
  return (
    <div>
      <PageHead
        title={query.data ? `Shelf ${query.data.code}` : 'Shelf'}
        about={query.data ? `${query.data.name}, ${query.data.floorName}. What belongs here, whether it is in or out.` : 'What belongs on this shelf.'}
      />
      <SectionStatus query={query} loadingMessage="Loading the shelf...">
        {({ books }) =>
          books.length === 0 ? (
            <EmptyState title="Nothing belongs here yet" description="Books appear once a copy has this shelf as its home." />
          ) : (
            <ul className="book-rows card">
              {books.map((b) => {
                const { text, good } = standing(b);
                return (
                  <BookRow key={b.bookId} to={paths.book(libraryId!, b.bookId)} title={b.title} authorName={b.authorName} coverUrl={b.coverUrl ?? undefined}>
                    <span className={`book-row-meta ${good ? 'good' : ''}`}>{text}</span>
                    {b.rating !== null && (
                      <span className="book-row-meta">
                        ★ {b.rating} from {b.reviewCount} {b.reviewCount === 1 ? 'review' : 'reviews'}
                      </span>
                    )}
                  </BookRow>
                );
              })}
            </ul>
          )
        }
      </SectionStatus>
    </div>
  );
};
