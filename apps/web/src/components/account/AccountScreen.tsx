import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SecurityDto } from '@library/contracts';
import { Download, KeyRound, Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate, formatDateTime } from '../../lib/dates';
import { clearSavedCards } from '../library-card/savedCards';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Dialog } from '../ui/Dialog';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';
import { ConfirmDialog } from './ConfirmDialog';
import { OwnershipOffers } from './OwnershipOffers';
import { PrivacyLink } from './PrivacyLink';
import { RecoveryCodes } from './RecoveryCodes';
import { AppPreferencesCard, ShortcutsCard } from '../preferences/PreferenceCards';
import { TwoFactorSetup } from './TwoFactorSetup';

const KEY = ['account', 'security'];
const buttons: React.CSSProperties = { display: 'flex', gap: '8px', flexWrap: 'wrap' };

/** A person's own sign-in, devices and data. The same whichever library they use. */
export const AccountScreen: React.FC = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: ({ signal }) => withSignal(signal, () => api.auth.security()) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY });
  return (
    <div className="account-page">
      <div className="page-head">
        <div>
          <h1>My Account</h1>
          <p>
            {user?.displayName}, {user?.email}
          </p>
        </div>
      </div>
      <OwnershipOffers />
      <SectionStatus query={query} loadingMessage="Loading your account...">
        {(security) => (
          <>
            <PasswordCard security={security} onChange={refresh} />
            <TwoStepCard security={security} onChange={refresh} />
            <DevicesCard security={security} onChange={refresh} />
            <AppPreferencesCard />
            <ShortcutsCard />
            <DataCard twoFactorOn={security.twoFactorEnabled} />
          </>
        )}
      </SectionStatus>
    </div>
  );
};

interface CardProps {
  security: SecurityDto;
  onChange: () => void;
}

const PasswordCard: React.FC<CardProps> = ({ security, onChange }) => {
  const { showToast } = useToast();
  const [changing, setChanging] = useState(false);
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <KeyRound size={18} aria-hidden="true" /> Password
      </h2>
      <p>Choose a new one if someone else may know it.</p>
      <Button size="sm" variant="secondary" onClick={() => setChanging(true)}>
        Change password
      </Button>
      {changing && (
        <ConfirmDialog
          title="Change password"
          description="Your other devices are signed out."
          confirmLabel="Save new password"
          password
          newPassword
          code={security.twoFactorEnabled}
          onConfirm={async (password, code, newPassword) => {
            await api.auth.changePassword(password, newPassword, code || undefined);
            showToast('Your password is changed, and your other devices are signed out.', 'success');
            setChanging(false);
            onChange();
          }}
          onClose={() => setChanging(false)}
        />
      )}
    </Card>
  );
};

const TwoStepCard: React.FC<CardProps> = ({ security, onChange }) => {
  const { showToast } = useToast();
  const [open, setOpen] = useState<'setup' | 'renew' | 'disable' | null>(null);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const close = () => {
    setOpen(null);
    setNewCodes(null);
    onChange();
  };
  const on = security.twoFactorEnabled;
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <ShieldCheck size={18} aria-hidden="true" /> Two-step sign-in <Pill variant={on ? 'green' : 'neutral'}>{on ? 'On' : 'Off'}</Pill>
      </h2>
      <p>
        {on
          ? `Signing in takes your password and a code from your authenticator app. ${
              security.recoveryCodesLeft === 1 ? '1 recovery code is' : `${security.recoveryCodesLeft} recovery codes are`
            } left.`
          : 'Ask for a code from an app on your phone as well as your password, so a stolen password is not enough.'}
      </p>
      <div style={buttons}>
        {on ? (
          <>
            <Button size="sm" variant="secondary" onClick={() => setOpen('renew')}>
              New recovery codes
            </Button>
            {security.twoFactorRequired ? (
              <span className="care-note" style={{ alignSelf: 'center' }}>
                Owners and admins can't turn it off.
              </span>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setOpen('disable')}>
                Turn off
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={() => setOpen('setup')}>
            Set up
          </Button>
        )}
      </div>

      {open === 'setup' && (
        <Dialog isOpen onClose={close} title="Set up two-step sign-in" description="Your other devices are signed out when it goes on.">
          <TwoFactorSetup onDone={close} />
        </Dialog>
      )}
      {open === 'renew' &&
        (newCodes ? (
          <Dialog isOpen onClose={close} title="New recovery codes">
            <RecoveryCodes codes={newCodes} onDone={close} />
          </Dialog>
        ) : (
          <ConfirmDialog
            title="Get new recovery codes?"
            description="Your old ones stop working."
            confirmLabel="Get new codes"
            code
            onConfirm={async (_, code) => setNewCodes((await api.auth.renewRecoveryCodes(code)).recoveryCodes)}
            onClose={close}
          />
        ))}
      {open === 'disable' && (
        <ConfirmDialog
          title="Turn off two-step sign-in?"
          description="Anyone with your password could then sign in as you."
          confirmLabel="Turn off"
          danger
          password
          code
          onConfirm={async (password, code) => {
            await api.auth.disableTwoFactor(password, code);
            showToast('Two-step sign-in is off.', 'success');
            close();
          }}
          onClose={close}
        />
      )}
    </Card>
  );
};

const DevicesCard: React.FC<CardProps> = ({ security: { sessions }, onChange }) => {
  const { showToast } = useToast();
  const signOut = useMutation({
    mutationFn: async (sessionId: string | 'others') => {
      if (sessionId === 'others') await api.auth.endOtherSessions();
      else await api.auth.endSession(sessionId);
    },
    onSuccess: (_, which) => showToast(which === 'others' ? 'Your other devices are signed out.' : 'That device is signed out.', 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: onChange,
  });
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <Laptop size={18} aria-hidden="true" /> Where you're signed in
      </h2>
      <ul className="device-list">
        {sessions.map((s) => {
          const Icon = /iPhone|iPad|Android/.test(s.device) ? Smartphone : Laptop;
          return (
            <li key={s.sessionId}>
              <Icon size={18} color="var(--muted)" aria-hidden="true" />
              <span style={{ flex: '1 1 200px' }}>
                <strong>{s.device}</strong>
                <span className="care-note">
                  Signed in {formatDate(s.signedInAt)}
                  {!s.current && `, last used ${formatDateTime(s.lastSeenAt)}`}
                </span>
              </span>
              {s.current ? (
                <Pill variant="green">This device</Pill>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={signOut.isPending}
                  aria-label={`Sign out ${s.device}`}
                  onClick={() => signOut.mutate(s.sessionId)}
                >
                  Sign out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {sessions.length > 1 && (
        <Button size="sm" variant="secondary" disabled={signOut.isPending} onClick={() => signOut.mutate('others')}>
          Sign out all other devices
        </Button>
      )}
    </Card>
  );
};

const DataCard: React.FC<{ twoFactorOn: boolean }> = ({ twoFactorOn }) => {
  const { showToast } = useToast();
  const [deleting, setDeleting] = useState(false);
  const download = useMutation({
    mutationFn: (format: 'json' | 'csv') => api.account.download(format),
    onSuccess: (name) => showToast(`Saved ${name}`, 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
  });
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <Download size={18} aria-hidden="true" /> Your data
      </h2>
      <p>
        Download everything the libraries hold about you: CSV opens in a spreadsheet, JSON is for other programs. <PrivacyLink />
      </p>
      <div style={buttons}>
        {(['csv', 'json'] as const).map((format) => (
          <Button key={format} size="sm" variant="secondary" disabled={download.isPending} onClick={() => download.mutate(format)}>
            Download {format.toUpperCase()}
          </Button>
        ))}
      </div>
      <div className="danger-zone">
        <span style={{ flex: '1 1 220px' }}>
          <strong>Delete my account</strong>
          <span className="care-note">Removes your name, lists, reviews and history from every library. It can't be undone.</span>
        </span>
        <Button size="sm" variant="danger" onClick={() => setDeleting(true)}>
          Delete account
        </Button>
      </div>
      {deleting && <DeleteDialog twoFactorOn={twoFactorOn} onClose={() => setDeleting(false)} />}
    </Card>
  );
};

const DeleteDialog: React.FC<{ twoFactorOn: boolean; onClose: () => void }> = ({ twoFactorOn, onClose }) => {
  const check = useQuery({
    queryKey: ['account', 'deletion'],
    queryFn: ({ signal }) => withSignal(signal, () => api.account.deletionCheck()),
    staleTime: 0,
    gcTime: 0,
  });
  if (!check.data || check.data.blockers.length > 0) {
    return (
      <Dialog isOpen onClose={onClose} title="Delete my account">
        <SectionStatus query={check} loadingMessage="Checking your loans and fines...">
          {({ blockers }) => (
            <>
              <p style={{ margin: '0 0 8px', fontSize: '14px' }}>Before your account can be deleted:</p>
              <ul className="plain-points">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </>
          )}
        </SectionStatus>
      </Dialog>
    );
  }
  return (
    <ConfirmDialog
      title="Delete my account"
      description="This can't be undone."
      confirmLabel="Delete my account"
      danger
      password
      code={twoFactorOn}
      onConfirm={async (password, code) => {
        await api.account.delete(password, code || undefined);
        clearSavedCards();
        window.location.assign('/');
      }}
      onClose={onClose}
    >
      <ul className="plain-points">
        <li>Your name, email address, lists, reviews, messages and reading history are removed.</li>
        <li>The libraries keep their counts of loans and records of money, without your name.</li>
        {check.data.warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </ConfirmDialog>
  );
};
