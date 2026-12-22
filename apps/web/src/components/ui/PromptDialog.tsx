import React, { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { CameraScanButton } from '../scanner/CameraScanner';
import { FormField, Textarea, TextInput } from './Input';

/** Asks for one piece of text (a reason, a barcode) before an action, and stays open if it fails. */
export const PromptDialog: React.FC<{
  title: string;
  description?: React.ReactNode;
  label: string;
  hint?: string;
  confirmLabel: string;
  optional?: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** Offers the camera, for a copy's barcode; the button's accessible name */
  scanLabel?: string;
  /** Hides what is typed, for a PIN */
  password?: boolean;
  inputMode?: 'numeric';
  /** Placed before the text field */
  children?: React.ReactNode;
  onConfirm: (text: string) => Promise<unknown>;
  onClose: () => void;
}> = ({ title, description, label, hint, confirmLabel, optional, multiline, maxLength = 500, scanLabel, password, inputMode, children, onConfirm, onClose }) => {
  const id = useId();
  const [text, setText] = useState('');
  const action = useMutation({ mutationFn: () => onConfirm(text.trim()), onSuccess: onClose });
  useEffect(() => document.getElementById(id)?.focus(), [id]);
  const field = { id, value: text, maxLength, onChange: (e: { target: { value: string } }) => setText(e.target.value) };

  return (
    <Dialog isOpen onClose={onClose} title={title} description={description}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          action.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
      >
        {children}
        <FormField label={label} hint={hint} htmlFor={id}>
          {multiline ? (
            <Textarea {...field} />
          ) : (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <TextInput {...field} type={password ? 'password' : 'text'} inputMode={inputMode} autoComplete="off" />
              {scanLabel && <CameraScanButton kind="copy" label={scanLabel} onScanned={setText} />}
            </div>
          )}
        </FormField>
        {action.isError && (
          <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
            {(action.error as Error).message}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button variant="secondary" type="button" onClick={onClose}>
            Go back
          </Button>
          <Button variant="primary" type="submit" disabled={action.isPending || (!optional && !text.trim())}>
            {action.isPending ? 'Saving...' : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
