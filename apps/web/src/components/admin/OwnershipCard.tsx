import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeySquare } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { ownershipApi } from '../../api/ownership';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/dates';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Select } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';

const OFFERS_KEY = ['ownership-offers'];

/** For an organization's owner: hand it over to another member. */
export const OwnershipCard: React.FC<{ orgId: string; orgName: string }> = ({ orgId, orgName }) => {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const offers = useQuery({ queryKey: OFFERS_KEY, queryFn: ({ signal }) => withSignal(signal, () => ownershipApi.offers()) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: OFFERS_KEY });
  const takeBack = useMutation({
    mutationFn: () => ownershipApi.withdraw(orgId),
    onSuccess: () => showToast('You took the offer back.', 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  return (
    <Card style={{ padding: '22px' }}>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '17px', margin: '0 0 8px' }}>
        <KeySquare size={18} aria-hidden="true" /> Ownership
      </h2>
      <SectionStatus query={offers} loadingMessage="Looking for an open offer...">
        {(list) => {
          const open = list.find((o) => o.organizationId === orgId);
          return open ? (
            <>
              <p style={{ margin: '0 0 12px', fontSize: '14px' }}>
                You offered {orgName} to <strong>{open.toName}</strong>. They have until {formatDate(open.expiresAt)} to accept, and you stay the
                owner until then.
              </p>
              <Button size="sm" variant="secondary" disabled={takeBack.isPending} onClick={() => takeBack.mutate()}>
                Take the offer back
              </Button>
            </>
          ) : (
            <>
              <p style={{ margin: '0 0 12px', fontSize: '14px' }}>
                You own {orgName}. If you are leaving, hand it over to another member. You become an admin once they accept.
              </p>
              <Button size="sm" variant="secondary" onClick={() => setChoosing(true)}>
                Hand over ownership
              </Button>
            </>
          );
        }}
      </SectionStatus>
      {choosing && (
        <HandOverDialog
          orgId={orgId}
          orgName={orgName}
          onClose={() => setChoosing(false)}
          onOffered={(name) => {
            showToast(`${name} can now accept under My Account.`, 'success');
            setChoosing(false);
            void refresh();
          }}
        />
      )}
    </Card>
  );
};

const HandOverDialog: React.FC<{ orgId: string; orgName: string; onClose: () => void; onOffered: (name: string) => void }> = ({
  orgId,
  orgName,
  onClose,
  onOffered,
}) => {
  const { user } = useAuth();
  const [toUserId, setToUserId] = useState('');
  const members = useQuery({ queryKey: ['members', orgId], queryFn: ({ signal }) => withSignal(signal, () => api.organizations.getMembers(orgId)) });
  const security = useQuery({ queryKey: ['account', 'security'], queryFn: ({ signal }) => withSignal(signal, () => api.auth.security()) });
  // Children's cards have no email address, and nobody who could accept.
  const candidates = members.data?.filter((m) => m.userId !== user?.userId && m.status === 'ACTIVE' && m.email);
  return (
    <ConfirmDialog
      title={`Hand over ${orgName}`}
      description="They are told about it, and have 7 days to accept."
      confirmLabel="Send the offer"
      password
      code={security.data?.twoFactorEnabled}
      onConfirm={async (password, code) => {
        if (!toUserId) throw new Error('Choose who takes over.');
        onOffered((await ownershipApi.offer(orgId, toUserId, password, code || undefined)).toName);
      }}
      onClose={onClose}
    >
      <ul className="plain-points">
        <li>They get full control, including who the admins are.</li>
        <li>You become an admin. The new owner can change that.</li>
        <li>Only they can hand it back to you.</li>
      </ul>
      <FormField
        label="New owner"
        error={members.isError ? (members.error as Error).message : undefined}
        hint={candidates?.length === 0 ? 'There is nobody to choose yet. Invite someone first.' : undefined}
      >
        <Select value={toUserId} onChange={(e) => setToUserId(e.target.value)} disabled={!candidates}>
          <option value="">{members.isPending ? 'Loading members...' : 'Choose a member'}</option>
          {candidates?.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.displayName} ({m.email})
            </option>
          ))}
        </Select>
      </FormField>
    </ConfirmDialog>
  );
};
