import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookWorkDto, ReservationStatus } from '@library/contracts';
import { Baby } from 'lucide-react';
import { withSignal } from '../../api/client';
import { familyApi } from '../../api/community';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Select } from '../ui/Input';
import { useToast } from '../ui/Toast';

/** On a book's page, for a parent: a hold on a child's card. Nothing for anyone else. */
export const HoldForChild: React.FC<{ book: BookWorkDto }> = ({ book }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const { data: people } = useQuery({
    queryKey: ['family', orgId, libraryId, 'people'],
    queryFn: ({ signal }) => withSignal(signal, () => familyApi.people(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  });
  const children = people?.slice(1) ?? [];
  const editions = book.editions ?? [];
  const [childId, setChildId] = useState('');
  const [editionId, setEditionId] = useState('');
  const child = children.find((c) => c.userId === childId) ?? children[0];
  const hold = useMutation({
    mutationFn: () => familyApi.placeHold(orgId!, libraryId!, child.userId, editionId || editions[0].editionId),
    onSuccess: ({ status }) =>
      showToast(
        `Hold placed for ${child.name}. ${status === ReservationStatus.WAITLISTED ? "They're on the waitlist." : 'A copy is being set aside.'}`,
        'success',
      ),
    onError: (err: Error) => showToast(err.message, 'error'),
  });
  if (!child || editions.length === 0) return null;
  return (
    <Card style={{ padding: '14px 20px' }}>
      <div className="event-row">
        <Baby size={18} color="var(--accent-text)" aria-hidden="true" />
        <span style={{ flex: '1 1 160px' }}>Place a hold on {children.length > 1 ? "a child's" : `${child.name}'s`} card</span>
        {children.length > 1 && (
          <Select
            aria-label="Child"
            style={{ width: 'auto' }}
            value={child.userId}
            onChange={(e) => setChildId(e.target.value)}
            options={children.map((c) => ({ value: c.userId, label: c.name }))}
          />
        )}
        {editions.length > 1 && (
          <Select
            aria-label="Edition"
            style={{ width: 'auto' }}
            value={editionId || editions[0].editionId}
            onChange={(e) => setEditionId(e.target.value)}
            options={editions.map((e) => ({ value: e.editionId, label: `${e.editionLabel}, ${e.format}` }))}
          />
        )}
        <Button size="sm" disabled={hold.isPending} onClick={() => hold.mutate()}>
          {hold.isPending ? 'Placing...' : `Hold for ${child.name.split(' ')[0]}`}
        </Button>
      </div>
    </Card>
  );
};
