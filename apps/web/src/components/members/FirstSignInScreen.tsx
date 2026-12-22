import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { PrivacyLink } from '../account/PrivacyLink';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, TextInput } from '../ui/Input';
import { ErrorState, LoadingState } from '../ui/StateIndicators';

/** Where a library's link leads: the person chooses their password and is signed in. */
export const FirstSignInScreen: React.FC = () => {
  const [token] = useState(() => window.location.hash.slice(1));
  const navigate = useNavigate();
  const { login, logout, isAuthenticated, user } = useAuth();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const info = useQuery({ queryKey: ['first-sign-in', token], queryFn: () => api.members.checkFirstLink(token), retry: false, staleTime: Infinity });
  const choose = useMutation({
    mutationFn: async () => {
      const { email } = await api.members.firstSignIn(token, password);
      await login(email, password);
    },
    onSuccess: () => navigate('/', { replace: true }),
  });
  const differs = again.length > 0 && again !== password;

  return (
    <main className="two-factor-required">
      <Card>
        {isAuthenticated ? (
          <div className="stack-form">
            <h1>You're signed in as {user?.email}</h1>
            <p>Sign out first if this link is for someone else.</p>
            <div className="dialog-actions">
              <Button onClick={() => navigate('/', { replace: true })}>Stay signed in</Button>
              <Button variant="primary" onClick={() => logout()}>
                Sign out
              </Button>
            </div>
          </div>
        ) : info.isPending ? (
          <LoadingState message="Checking your link..." />
        ) : info.isError ? (
          <>
            <ErrorState title="This link doesn't work" message={(info.error as Error).message} />
            <Button onClick={() => navigate('/', { replace: true })}>Go to sign in</Button>
          </>
        ) : (
          <form
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              choose.mutate();
            }}
          >
            <h1>Welcome, {info.data.name}</h1>
            <p>Choose a password. You'll sign in with it and {info.data.email}.</p>
            <input type="hidden" autoComplete="username" value={info.data.email} readOnly />
            <FormField label="New password" hint="At least 8 characters" htmlFor="first-password">
              <TextInput id="first-password" type="password" autoComplete="new-password" minLength={8} maxLength={200} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
            <FormField label="New password again" htmlFor="first-password-again">
              <TextInput id="first-password-again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </FormField>
            {(differs || choose.isError) && (
              <p role="alert" className="form-problem">
                {differs ? "The passwords aren't the same." : (choose.error as Error).message}
              </p>
            )}
            <Button type="submit" variant="primary" disabled={choose.isPending || password.length < 8 || again !== password}>
              {choose.isPending ? 'Signing in...' : 'Save and sign in'}
            </Button>
            <PrivacyLink />
          </form>
        )}
      </Card>
    </main>
  );
};
