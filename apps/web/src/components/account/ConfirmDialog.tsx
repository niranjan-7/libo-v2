import React, { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { NewPasswordFields } from './NewPasswordFields';

/** Asks for the password, a two-step code, or both, before something a borrowed device shouldn't be enough for. */
export const ConfirmDialog: React.FC<{
  title: string;
  description?: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  password?: boolean;
  /** Also asks for a new password, which `onConfirm` gets last */
  newPassword?: boolean;
  code?: boolean;
  onConfirm: (password: string, code: string, newPassword: string) => Promise<unknown>;
  onClose: () => void;
  children?: React.ReactNode;
}> = ({ title, description, confirmLabel, danger, password, newPassword, code, onConfirm, onClose, children }) => {
  const id = useId();
  const [typed, setTyped] = useState({ password: '', code: '' });
  const [chosen, setChosen] = useState('');
  const confirm = useMutation({ mutationFn: () => onConfirm(typed.password, typed.code.trim(), chosen) });
  return (
    <Dialog isOpen onClose={onClose} title={title} description={description}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          confirm.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
      >
        {children}
        {password && (
          <FormField label={newPassword ? 'Current password' : 'Your password'} htmlFor={`${id}-password`}>
            <TextInput
              id={`${id}-password`}
              type="password"
              autoComplete="current-password"
              value={typed.password}
              onChange={(e) => setTyped({ ...typed, password: e.target.value })}
            />
          </FormField>
        )}
        {newPassword && <NewPasswordFields onChange={setChosen} />}
        {code && (
          <FormField label="Code from your authenticator app" hint="Or a recovery code" htmlFor={`${id}-code`}>
            <TextInput
              id={`${id}-code`}
              autoComplete="one-time-code"
              maxLength={30}
              value={typed.code}
              onChange={(e) => setTyped({ ...typed, code: e.target.value })}
            />
          </FormField>
        )}
        {confirm.isError && (
          <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
            {(confirm.error as Error).message}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button type="button" variant="secondary" onClick={onClose}>
            Go back
          </Button>
          <Button
            type="submit"
            variant={danger ? 'danger' : 'primary'}
            disabled={confirm.isPending || (password && !typed.password) || (newPassword && !chosen) || (code && !typed.code.trim())}
          >
            {confirm.isPending ? 'Working...' : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
