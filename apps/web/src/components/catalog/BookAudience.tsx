import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Audience, BookWorkDto } from '@library/contracts';
import { Users } from 'lucide-react';
import { audienceApi } from '../../api/community';
import { useDeskIds } from '../circulation/desk/queries';
import { useCan } from '../shell/useCan';
import { Card } from '../ui/Card';
import { Select } from '../ui/Input';
import { useToast } from '../ui/Toast';

/** On a book's page, for staff: who it is for. Children's cards and reading challenges can go by it. */
export const BookAudience: React.FC<{ book: BookWorkDto }> = ({ book }) => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()('CATALOG');
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (audience: Audience | null) => audienceApi.set(orgId!, libraryId!, book.bookId, audience),
    onSuccess: (saved) => queryClient.setQueryData(['book', orgId, libraryId, book.bookId], saved),
    onError: (err: Error) => showToast(err.message, 'error'),
  });
  if (!isStaff) return null;
  return (
    <Card style={{ padding: '14px 20px' }}>
      <div className="event-row">
        <Users size={18} color="var(--accent-text)" aria-hidden="true" />
        <label htmlFor="book-audience" style={{ flex: '1 1 220px' }}>
          Who is this book for?
          <small style={{ display: 'block', color: 'var(--muted)' }}>Parents can limit a child's card to books for children.</small>
        </label>
        <Select
          id="book-audience"
          style={{ width: 'auto' }}
          disabled={save.isPending}
          value={book.audience ?? ''}
          onChange={(e) => save.mutate((e.target.value || null) as Audience | null)}
          options={[
            { value: '', label: `By its categories${book.audience ? '' : book.forChildren ? ' (children)' : ' (not for children)'}` },
            { value: 'CHILDREN', label: 'Children' },
            { value: 'TEEN', label: 'Teenagers' },
            { value: 'ADULT', label: 'Adults' },
          ]}
        />
      </div>
    </Card>
  );
};
