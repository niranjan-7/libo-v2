import React from 'react';
import { StatusBadge } from './Pill';
import { Button } from './Button';
import { ArrowUpRight } from 'lucide-react';
import { CoverImage } from './CoverImage';

export interface BookItem {
  id?: string | number;
  title: string;
  author: string;
  year?: number | string;
  tag: string;
  status: string;
  copies: number;
  /** Left out until readers have rated it */
  rating?: string | number;
  isbn?: string;
  coverUrl?: string;
}

/** The generated cover's colour scheme for a genre. */
export const coverPalette = (tag: string): string => {
  const lower = tag.toLowerCase();
  if (lower.includes('nonfiction')) return 'nonfiction';
  if (lower.includes('mystery')) return 'mystery';
  if (lower.includes('thriller')) return 'thriller';
  if (lower.includes('sci') || lower.includes('space')) return 'scifi';
  return 'fiction';
};

export interface BookCardProps {
  book: BookItem;
  onExplore?: (book: BookItem) => void;
  /** Shown beside the rating, e.g. a want-to-read button. */
  action?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export const BookCard: React.FC<BookCardProps> = ({
  book,
  onExplore,
  action,
  className = '',
  style,
}) => {
  const palette = coverPalette(book.tag);

  return (
    <article className={`book-card modern-book-card ${className}`} style={style}>
      {/* Cover Art */}
      <div className={`book-cover cover-art ${palette}`}>
        <span className="cover-kicker">{book.tag.toUpperCase()}</span>
        <strong>{book.title}</strong>
        <span className="cover-author">{book.author}</span>
        <i className="cover-orbit" aria-hidden="true" />
        <CoverImage src={book.coverUrl} title={book.title} />
      </div>

      {/* Book Information */}
      <div className="book-info">
        <div className="book-meta-top">
          <StatusBadge status={book.status} />
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {book.rating !== undefined && (
              <span className="rating" title={`${book.rating} out of 5 stars`}>
                ★ {book.rating}
              </span>
            )}
            {action}
          </span>
        </div>

        <h3>{book.title}</h3>
        <p className="book-byline">
          by {book.author}
          {book.year && <> &bull; {book.year}</>}
        </p>

        <div className="book-card-foot">
          <span className="book-copy-count">
            <span style={{ color: 'var(--accent-text)', fontWeight: 800 }}>▤</span>
            {book.copies} {book.copies === 1 ? 'copy' : 'copies'} &bull; {book.tag}
          </span>

          <Button
            variant="primary"
            size="sm"
            onClick={() => onExplore && onExplore(book)}
            iconRight={<ArrowUpRight size={13} />}
          >
            Explore title
          </Button>
        </div>
      </div>
    </article>
  );
};
