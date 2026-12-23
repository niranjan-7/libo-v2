import React from 'react';
import { Heart } from 'lucide-react';
import { useWishlist } from './useWishlist';

/** Adds a book to the reader's want-to-read list, or takes it off. */
export const WishlistButton: React.FC<{ bookId: string; title: string; compact?: boolean }> = ({
  bookId,
  title,
  compact = false,
}) => {
  const { query, toggle, has } = useWishlist();
  const listed = has(bookId);
  const label = listed ? 'On your want-to-read list' : 'Want to read';
  return (
    <button
      type="button"
      className={compact ? 'icon-btn wishlist-btn' : 'btn'}
      aria-pressed={listed}
      aria-label={compact ? `Want to read: ${title}` : undefined}
      title={listed ? 'Remove from your want-to-read list' : 'Add to your want-to-read list'}
      // Until the list has loaded there's no telling whether this would add or remove.
      disabled={!query.data || toggle.isPending}
      onClick={() => toggle.mutate({ bookId, title, listed })}
    >
      <Heart size={compact ? 15 : 16} fill={listed ? 'currentColor' : 'none'} color="var(--accent-text)" aria-hidden="true" />
      {!compact && label}
    </button>
  );
};
