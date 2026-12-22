import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { NewPasswordFields } from './NewPasswordFields';

/** Where the emailed link leads. Its token is after the #, and leaves the address bar at once. */
export const ResetPasswordScreen: React.FC = () => {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState(hash.slice(1));
  useEffect(() => {
    document.title = 'Choose a new password · Library Platform';
  }, []);
  useEffect(() => {
    if (!hash) return;
    setToken(hash.slice(1));
    navigate(pathname, { replace: true });
  }, [hash, pathname, navigate]);
  return (
    <main className="narrow-page">
      <h1>Choose a new password</h1>
      <Card style={{ padding: '24px' }}>
        {token ? (
          <ResetForm key={token} token={token} />
        ) : (
          <p style={{ margin: 0 }}>
            Open the link in your email again, or <Link to={paths.forgotPassword}>ask for a new one</Link>.
          </p>
        )}
      </Card>
    </main>
  );
};

const ResetForm: React.FC<{ token: string }> = ({ token }) => {
  const [password, setPassword] = useState('');
  const reset = useMutation({ mutationFn: () => api.auth.resetPassword(token, password) });
  if (reset.isSuccess) {
    return (
      <div role="status">
        <p style={{ marginTop: 0 }}>
          <strong>Your password is changed,</strong> and all your devices are signed out. If you use two-step sign-in, you still need your code.
        </p>
        {/* Loads the app afresh: this browser may have been one of those devices. */}
        <a href="/" className="btn primary">
          Sign in
        </a>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (password) reset.mutate();
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
    >
      <NewPasswordFields onChange={setPassword} />
      {reset.isError && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
          {reset.error.message} <Link to={paths.forgotPassword}>Get a new link</Link>
        </div>
      )}
      <Button type="submit" variant="primary" disabled={reset.isPending || !password}>
        {reset.isPending ? 'Saving...' : 'Save new password'}
      </Button>
    </form>
  );
};
