import React from 'react';
import { Armchair } from 'lucide-react';
import { useSeats } from './useSeats';

/** For readers: how many seats are free. Nothing when the library doesn't count them. */
export const SeatsLine: React.FC = () => {
  const { data } = useSeats().query;
  if (!data?.enabled || !data.open) return null;
  return (
    <p className="seats-line">
      <Armchair size={14} aria-hidden="true" />
      {data.rooms.map((r) => (
        <span key={r.roomId}>
          {r.name}: {r.seats - r.taken} of {r.seats} seats free
        </span>
      ))}
    </p>
  );
};
