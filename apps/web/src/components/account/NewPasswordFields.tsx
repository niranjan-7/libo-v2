import React, { useId, useState } from 'react';
import { FormField, TextInput } from '../ui/Input';

export const MIN_PASSWORD_LENGTH = 8;

/** A new password, typed twice. Passes it on once both match and it's long enough, and '' until then. */
export const NewPasswordFields: React.FC<{ onChange: (password: string) => void }> = ({ onChange }) => {
  const id = useId();
  const [typed, setTyped] = useState({ first: '', again: '' });
  const update = (next: typeof typed) => {
    setTyped(next);
    onChange(next.first.length >= MIN_PASSWORD_LENGTH && next.first === next.again ? next.first : '');
  };
  // Not while they are still typing the same thing.
  const differs = typed.again !== '' && !typed.first.startsWith(typed.again);
  return (
    <>
      <FormField label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters`} htmlFor={`${id}-first`}>
        <TextInput
          id={`${id}-first`}
          type="password"
          autoComplete="new-password"
          maxLength={200}
          value={typed.first}
          onChange={(e) => update({ ...typed, first: e.target.value })}
        />
      </FormField>
      <FormField label="New password again" error={differs ? "The two passwords don't match." : undefined} htmlFor={`${id}-again`}>
        <TextInput
          id={`${id}-again`}
          type="password"
          autoComplete="new-password"
          maxLength={200}
          error={differs}
          value={typed.again}
          onChange={(e) => update({ ...typed, again: e.target.value })}
        />
      </FormField>
    </>
  );
};
