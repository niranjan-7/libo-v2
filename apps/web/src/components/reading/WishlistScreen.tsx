import React from 'react';
import { Link } from 'react-router-dom';
import { Heart, X } from 'lucide-react';
import { WishlistItemDto } from '@library/contracts';
import { useAuth } from '../../context/AuthContext';
import { usePlaceHold } from '../circulation/usePlaceHold';
import { paths } from '../shell/navigation';
import { Button, IconButton } from '../ui/Button';
import { Tip } from '../preferences/Tip';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { BookRow } from './BookRow';
import { useWishlist } from './useWishlist';

export const shelfText = (item: Pick<WishlistItemDto, 'availableCopies' | 'totalCopies'>) =>
  item.availableCopies > 0
    ? `${item.availableCopies} on the shelf`
    : item.totalCopies > 0
      ? 'All copies out'
      : 'No copies at this library';

/** The reader's private want-to-read list; the API puts what's on the shelf now first. */
export const WishlistScreen: React.FC = () => {
  const { currentLibrary } = useAuth();
  const { query, toggle } = useWishlist();
  const hold = usePlaceHold();
  const libraryId = currentLibrary?.libraryId;
  if (!libraryId) return null;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Want to Read</h1>
          <p>Only you can see this list. We'll tell you when a book on it is back on the shelf at {currentLibrary.name}.</p>
        </div>
      </div>

      <SectionStatus query={query} loadingMessage="Loading your list...">
        {(items) =>
          items.length === 0 ? (
            <>
              <><EmptyState
                icon={<Heart size={22} />}
                title="Nothing on your list yet"
                description="Tap the heart on any book to keep it here."
              />
<Tip>Books that are on the shelf right now come first on this list.</Tip></>
              <p style={{ textAlign: 'center' }}>
                <Link to={paths.librarySection(libraryId, 'catalog')}>Browse the catalog</Link>
              </p>
            </>
          ) : (
            <ul className="book-rows card">
              {items.map((item) => (
                <BookRow
                  key={item.bookId}
                  to={paths.book(libraryId, item.bookId)}
                  {...item}
                  actions={
                    <>
                      {item.mine === null && item.holdEditionId && (
                        <Button
                          size="sm"
                          variant={item.availableCopies > 0 ? 'primary' : 'secondary'}
                          disabled={hold.isPending}
                          isLoading={hold.isPending && hold.variables?.editionId === item.holdEditionId}
                          onClick={() => hold.mutate({ editionId: item.holdEditionId!, title: item.title })}
                          aria-label={`Place hold on ${item.title}`}
                        >
                          Place hold
                        </Button>
                      )}
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${item.title} from your list`}
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ bookId: item.bookId, title: item.title, listed: true })}
                      >
                        <X size={15} />
                      </IconButton>
                    </>
                  }
                >
                  <span className={`book-row-meta ${item.availableCopies > 0 && !item.mine ? 'good' : ''}`}>
                    {item.mine === 'ON_LOAN' ? 'You have it on loan' : item.mine === 'ON_HOLD' ? 'On hold for you' : shelfText(item)}
                  </span>
                </BookRow>
              ))}
            </ul>
          )
        }
      </SectionStatus>
    </div>
  );
};
