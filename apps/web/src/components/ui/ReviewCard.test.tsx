import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReviewCard, ReviewItem } from './ReviewCard';

const review: ReviewItem = {
  id: 'r1',
  title: 'A quiet masterpiece',
  author: 'Reader One',
  excerpt: 'Loved it.',
  initialUpvotes: 3,
  initialDownvotes: 1,
  initialUserVote: 0,
};

const upButton = () => screen.getByRole('button', { name: /^Helpful/ });
const downButton = () => screen.getByRole('button', { name: /^Not helpful/ });

describe('ReviewCard voting', () => {
  afterEach(cleanup);

  it('upvotes, then removes the vote when pressed again', async () => {
    const onVote = vi.fn().mockResolvedValue(undefined);
    render(<ReviewCard review={review} onVote={onVote} />);

    fireEvent.click(upButton());
    await waitFor(() => expect(onVote).toHaveBeenLastCalledWith('r1', 1));
    expect(upButton().getAttribute('aria-pressed')).toBe('true');
    expect(upButton().getAttribute('aria-label')).toMatch(/^Helpful \(4\)/);

    fireEvent.click(upButton());
    await waitFor(() => expect(onVote).toHaveBeenLastCalledWith('r1', 0));
    expect(upButton().getAttribute('aria-pressed')).toBe('false');
    expect(upButton().getAttribute('aria-label')).toMatch(/^Helpful \(3\)/);
  });

  it('switches an upvote to a downvote', async () => {
    const onVote = vi.fn().mockResolvedValue(undefined);
    render(<ReviewCard review={{ ...review, initialUserVote: 1 }} onVote={onVote} />);

    fireEvent.click(downButton());
    await waitFor(() => expect(onVote).toHaveBeenLastCalledWith('r1', -1));
    expect(downButton().getAttribute('aria-pressed')).toBe('true');
    expect(upButton().getAttribute('aria-pressed')).toBe('false');
    expect(upButton().getAttribute('aria-label')).toMatch(/^Helpful \(2\)/);
  });

  it('rolls the vote back if the server rejects it', async () => {
    const onVote = vi.fn().mockRejectedValue(new Error('network down'));
    render(<ReviewCard review={review} onVote={onVote} />);

    fireEvent.click(upButton());
    await waitFor(() => expect(onVote).toHaveBeenCalled());
    await waitFor(() => expect(upButton().getAttribute('aria-pressed')).toBe('false'));
    expect(upButton().getAttribute('aria-label')).toMatch(/^Helpful \(3\)/);
  });
});
