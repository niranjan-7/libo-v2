import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus } from 'lucide-react';
import { seatsApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';
import { useToast } from '../ui/Toast';
import { useSeats } from './useSeats';

/** At the desk: one tap for each person who sits down or leaves. */
export const SeatCounter: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { key, query } = useSeats();
  const change = useMutation({
    mutationFn: ({ roomId, by }: { roomId: string; by: 1 | -1 }) => seatsApi.change(orgId!, libraryId!, roomId, by),
    onSuccess: (seats) => queryClient.setQueryData(key, seats),
    onError: (err: Error) => showToast(err.message, 'error'),
  });
  const { data } = query;
  if (!data?.enabled || !data.open) return null;
  return (
    <section className="card seat-counter" aria-label="Seats taken">
      {data.rooms.map((r) => (
        <div key={r.roomId}>
          <span>{r.name}</span>
          <button type="button" className="icon-btn" aria-label={`Someone left ${r.name}`} disabled={r.taken === 0} onClick={() => change.mutate({ roomId: r.roomId, by: -1 })}>
            <Minus size={16} />
          </button>
          <strong aria-live="polite">
            {r.taken} of {r.seats}
          </strong>
          <button type="button" className="icon-btn" aria-label={`Someone sat down in ${r.name}`} disabled={r.taken === r.seats} onClick={() => change.mutate({ roomId: r.roomId, by: 1 })}>
            <Plus size={16} />
          </button>
        </div>
      ))}
    </section>
  );
};
