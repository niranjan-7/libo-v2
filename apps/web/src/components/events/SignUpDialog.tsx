import React, { useState } from 'react';
import { EventsDto, LibraryEventDto } from '@library/contracts';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select } from '../ui/Input';
import { whenText } from './eventText';

/** Asks who it is for (a parent can sign up a child) and, for a series, how many sessions. */
export const SignUpDialog: React.FC<{
  event: LibraryEventDto;
  people: EventsDto['people'];
  busy: boolean;
  onSignUp: (userId: string, laterToo: boolean) => void;
  onClose: () => void;
}> = ({ event, people, busy, onSignUp, onClose }) => {
  const missing = people.filter((p) => !event.mine.some((m) => m.userId === p.userId));
  const [userId, setUserId] = useState(missing[0]?.userId ?? '');
  const [laterToo, setLaterToo] = useState(false);
  return (
    <Dialog isOpen onClose={onClose} title={`Sign up for "${event.title}"`} description={`${whenText(event)}, ${event.place}`}>
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSignUp(userId, laterToo);
        }}
      >
        {people.length > 1 && (
          <FormField label="Who is coming?" htmlFor="signup-who">
            <Select
              id="signup-who"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              options={missing.map((p) => ({ value: p.userId, label: p.userId === people[0].userId ? 'Me' : p.name }))}
            />
          </FormField>
        )}
        {event.seriesId && (
          <label className="check-row">
            <input type="checkbox" checked={laterToo} onChange={(e) => setLaterToo(e.target.checked)} />
            And all later sessions
          </label>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Go back
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !userId}>
            {busy ? 'Signing up...' : 'Sign up'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
