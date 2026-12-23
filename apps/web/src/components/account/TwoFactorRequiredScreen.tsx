import React, { useEffect } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { TwoFactorSetup } from './TwoFactorSetup';

/** All an owner or admin sees until two-step sign-in is on, where the server asks for it. */
export const TwoFactorRequiredScreen: React.FC = () => {
  const { user, logout, refreshData } = useAuth();
  useEffect(() => {
    document.title = 'Set up two-step sign-in · Library Platform';
  }, []);
  return (
    <main className="narrow-page">
      <Card style={{ padding: '28px' }}>
        <ShieldCheck size={32} color="var(--accent-text)" aria-hidden="true" />
        <h1>Set up two-step sign-in</h1>
        <p>
          Owners and admins can see everyone's records, so a password alone isn't enough. From now on you'll also enter a code from an app
          on your phone.
        </p>
        <TwoFactorSetup onDone={() => void refreshData()} />
      </Card>
      <p className="care-note" style={{ textAlign: 'center' }}>
        Signed in as {user?.email}{' '}
        <Button size="sm" variant="ghost" onClick={() => void logout()}>
          Sign out
        </Button>
      </p>
    </main>
  );
};
