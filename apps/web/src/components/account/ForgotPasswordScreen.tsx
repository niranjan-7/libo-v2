import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, TextInput } from '../ui/Input';

/** Asks for a link to choose a new password. Never says whether the address has an account. */
export const ForgotPasswordScreen: React.FC = () => {
  const { state } = useLocation();
  const [email, setEmail] = useState<string>(state?.email ?? '');
  const ask = useMutation({ mutationFn: () => api.auth.forgotPassword(email.trim()) });
  useEffect(() => {
    document.title = 'Forgotten password · Library Platform';
  }, []);
  return (
    <main className="narrow-page">
      <Link to="/" className="btn secondary sm">
        <ArrowLeft size={14} aria-hidden="true" /> Back to sign in
      </Link>
      <h1>Forgotten password</h1>
      <Card style={{ padding: '24px' }}>
        {!ask.data ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask.mutate();
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <p style={{ margin: 0 }}>Enter the email address of your account, and we'll send you a link to choose a new password.</p>
            <FormField label="Email address" htmlFor="forgot-email">
              <TextInput id="forgot-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            {ask.isError && (
              <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
                {ask.error.message}
              </div>
            )}
            <Button type="submit" variant="primary" disabled={ask.isPending || !email.trim()}>
              {ask.isPending ? 'Sending...' : 'Send the link'}
            </Button>
          </form>
        ) : (
          <div role="status">
            {ask.data.emailAvailable ? (
              <>
                <p style={{ marginTop: 0 }}>
                  <strong>Check your email.</strong> If {email.trim()} has an account, a link is on its way. It works once, for an hour.
                </p>
                <p style={{ marginBottom: 0 }}>Nothing after a few minutes? Look in your spam folder, or ask the staff at your library.</p>
              </>
            ) : (
              <p style={{ margin: 0 }}>
                <strong>We can't send you a link.</strong> Email isn't set up here, so please ask the staff at your library for help with your
                password.
              </p>
            )}
          </div>
        )}
      </Card>
    </main>
  );
};
