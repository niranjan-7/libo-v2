import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SeatSettings } from '@library/contracts';
import { Armchair, Plus } from 'lucide-react';
import { seatsApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/Input';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { useSeats } from './useSeats';

/** In the settings: whether seats are counted, and in which rooms. */
export const SeatsCard: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { key, query } = useSeats();
  const [form, setForm] = useState<SeatSettings | null>(null);
  const loaded = query.data;
  useEffect(() => {
    // Once: the count refreshes every minute and must not undo what is being typed.
    if (loaded) setForm((f) => f ?? { enabled: loaded.enabled, rooms: loaded.rooms.map(({ roomId, name, seats }) => ({ roomId, name, seats })) });
  }, [loaded]);
  const save = useMutation({
    mutationFn: () => seatsApi.save(orgId!, libraryId!, form!),
    onSuccess: (seats) => {
      queryClient.setQueryData(key, seats);
      showToast('Saved.', 'success');
    },
  });
  if (!form) return null;
  const setRoom = (roomId: string, change: Partial<SeatSettings['rooms'][number]>) =>
    setForm({ ...form, rooms: form.rooms.map((r) => (r.roomId === roomId ? { ...r, ...change } : r)) });
  return (
    <section className="card" aria-label="Seat count">
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="card-title-row">
          <Armchair size={18} aria-hidden="true" />
          <div>
            <h2>Seat count</h2>
            <small>Staff tap when someone sits down or leaves; readers see how many seats are free. It starts at zero every day.</small>
          </div>
        </div>
        <Switch label="Count seats" checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} />
        {form.enabled && (
          <>
            {form.rooms.map((r, i) => (
              <div key={r.roomId} className="seat-room">
                <TextInput aria-label={`Name of room ${i + 1}`} required maxLength={60} placeholder="Quiet room" value={r.name} onChange={(e) => setRoom(r.roomId, { name: e.target.value })} />
                <TextInput
                  aria-label={`Seats in room ${i + 1}`}
                  type="number"
                  required
                  min={1}
                  max={5000}
                  value={r.seats || ''}
                  onChange={(e) => setRoom(r.roomId, { seats: Number(e.target.value) })}
                />
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove room ${i + 1}`} onClick={() => setForm({ ...form, rooms: form.rooms.filter((x) => x.roomId !== r.roomId) })}>
                  Remove
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                size="sm"
                iconLeft={<Plus size={14} />}
                disabled={form.rooms.length >= 20}
                onClick={() => setForm({ ...form, rooms: [...form.rooms, { roomId: crypto.randomUUID(), name: '', seats: 20 }] })}
              >
                Add a room
              </Button>
            </div>
          </>
        )}
        {save.isError && (
          <p role="alert" className="form-problem">
            {(save.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save seat count'}
          </Button>
        </div>
      </form>
    </section>
  );
};
