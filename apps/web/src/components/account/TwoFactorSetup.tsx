import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client';
import { cardQrDataUrl } from '../library-card/cardQr';
import { Button } from '../ui/Button';
import { FormField, TextInput } from '../ui/Input';
import { RecoveryCodes } from './RecoveryCodes';

/** Password, then the QR code and a first code from the app, then the recovery codes. */
export const TwoFactorSetup: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const start = useMutation({
    mutationFn: async () => {
      const { secret, uri } = await api.auth.setUpTwoFactor(password);
      return { secret, qr: await cardQrDataUrl(uri) };
    },
  });
  const enable = useMutation({ mutationFn: () => api.auth.enableTwoFactor(code.trim()), onError: () => setCode('') });

  if (enable.data) return <RecoveryCodes codes={enable.data.recoveryCodes} onDone={onDone} />;
  const step = start.data ? enable : start;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        step.mutate();
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
    >
      {!start.data ? (
        <FormField label="Your password" htmlFor="two-factor-password">
          <TextInput
            id="two-factor-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
      ) : (
        <>
          <p style={{ margin: 0, fontSize: '14px' }}>
            Scan this with an authenticator app such as Google Authenticator, Microsoft Authenticator or your password manager.
          </p>
          <img className="two-factor-qr" src={start.data.qr} alt="QR code for your authenticator app" />
          <details style={{ fontSize: '13px' }}>
            <summary>Can't scan it?</summary>
            <p style={{ margin: '8px 0 0' }}>
              Type this key into the app: <code className="two-factor-key">{start.data.secret.match(/.{4}/g)!.join(' ')}</code>
            </p>
          </details>
          <FormField label="The 6-digit code the app shows" htmlFor="two-factor-code">
            <TextInput
              id="two-factor-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </FormField>
        </>
      )}
      {step.isError && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
          {(step.error as Error).message}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button type="submit" variant="primary" disabled={step.isPending || (start.data ? !code.trim() : !password)}>
          {step.isPending ? 'Checking...' : start.data ? 'Turn on' : 'Continue'}
        </Button>
      </div>
    </form>
  );
};
