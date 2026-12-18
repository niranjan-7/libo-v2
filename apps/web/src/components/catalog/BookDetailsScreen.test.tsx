import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { BookWorkDto, ReviewDto } from '@library/contracts';
import { ToastProvider } from '../ui/Toast';
import { BookDetailsScreen } from './BookDetailsScreen';
import { api } from '../../api/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../../test/queryTestUtils';

// Stable objects, like the real context: new ones each render would re-run every data effect.
const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org-1' } },
  currentLibrary: { libraryId: 'lib-1', name: 'Main' },
  currentRole: 'MEMBER',
  user: { userId: 'u-1' },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

const book: BookWorkDto = {
  bookId: 'book-1',
  title: 'Dune',
  status: 'ACTIVE',
  authors: [],
  categories: [],
  editions: [],
  totalCopies: 0,
  availableCopies: 0,
  averageRating: 4,
  reviewCount: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const review = (reviewId: string, bookId = 'book-1'): ReviewDto => ({
  reviewId,
  bookId,
  userId: 'u-2',
  authorName: 'Bea',
  rating: 5,
  title: `Review ${reviewId}`,
  body: 'Great',
  status: 'PUBLISHED',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  upvotesCount: 0,
  downvotesCount: 0,
  score: 0,
  commentsCount: 0,
});

let location = '';
const LocationProbe = () => {
  const l = useLocation();
  location = l.pathname + l.search;
  return null;
};

const renderAt = (url: string) =>
  render(
    <QueryClientProvider client={testQueryClient()}>
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <Routes>
          <Route
            path="/l/lib-1/catalog/:bookId"
            element={
              <>
                <BookDetailsScreen bookId={url.split('/')[4].split('?')[0]} onBack={() => {}} />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </ToastProvider>
    </MemoryRouter>
    </QueryClientProvider>,
  );

describe('BookDetailsScreen shared review links', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(api.catalog, 'getBookDetails').mockResolvedValue(book);
    vi.spyOn(api.catalog, 'getAlsoBorrowed').mockResolvedValue({ items: [] });
    vi.spyOn(api.community, 'checkEligibility').mockResolvedValue({
      canReview: false,
      policy: { requireBorrowBeforeReview: false, minAccountAgeDays: 0 },
    } as never);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('scrolls to and highlights the shared review, then drops the parameter', async () => {
    vi.spyOn(api.community, 'getReviewsForBook').mockResolvedValue([review('r-1'), review('r-2')]);
    const deepLink = vi.spyOn(api.community, 'getDeepLinkReview');
    renderAt('/l/lib-1/catalog/book-1?reviewId=r-2');

    await screen.findByText('Review r-2');
    await waitFor(() => expect(document.getElementById('review-r-2')?.className).toBe('review-highlight'));
    expect(document.getElementById('review-r-1')?.className).toBe('');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(deepLink).not.toHaveBeenCalled();
    await waitFor(() => expect(location).toBe('/l/lib-1/catalog/book-1'));
  });

  it("follows a review that belongs to another book to that book's page", async () => {
    vi.spyOn(api.community, 'getReviewsForBook').mockResolvedValue([]);
    vi.spyOn(api.community, 'getDeepLinkReview').mockResolvedValue({
      review: review('r-9', 'book-2'),
      bookTitle: 'Emma',
      accessLevel: 'PUBLIC',
    });
    renderAt('/l/lib-1/catalog/book-1?reviewId=r-9');
    await waitFor(() => expect(location).toBe('/l/lib-1/catalog/book-2?reviewId=r-9'));
  });
});
