import React from 'react';
import { Link } from 'react-router-dom';
import { coverPalette } from '../ui/BookCard';
import { CoverImage } from '../ui/CoverImage';

interface BookRowProps {
  to: string;
  title: string;
  authorName?: string | null;
  categoryName?: string | null;
  coverUrl?: string;
  /** Under the author, e.g. "2 on the shelf". */
  children?: React.ReactNode;
  /** Buttons at the end of the row. */
  actions?: React.ReactNode;
}

/** One book in a reader's list: cover, title and a line or two, linking to where it's handled. */
export const BookRow: React.FC<BookRowProps> = ({ to, title, authorName, categoryName, coverUrl, children, actions }) => (
  <li className="book-row">
    <Link to={to} className="book-row-link">
      <span className={`cover-art book-row-cover ${coverPalette(categoryName ?? '')}`} aria-hidden="true">
        <CoverImage src={coverUrl} title={title} />
      </span>
      <span className="book-row-text">
        <strong>{title}</strong>
        {authorName && <span className="book-row-meta">{authorName}</span>}
        {children}
      </span>
    </Link>
    {actions && <div className="book-row-actions">{actions}</div>}
  </li>
);
