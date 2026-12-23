import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { OwnershipOfferDto } from '@library/contracts';
import { KeySquare } from 'lucide-react';
import { withSignal } from '../../api/client';
import { ownershipApi } from '../../api/ownership';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/dates';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { useToast } from '../ui/Toast';
import { ConfirmDialog } from './ConfirmDialog';

const KEY = ['ownership-offers'];

/** Organizations someone wants to hand over to this person. Shows nothing when there are none. */
export const OwnershipOffers: React.FC = () => {
  const { user } = useAuth();
  const { data } = useQuery({ queryKey: KEY, queryFn: ({ signal }) => withSignal(signal, () => ownershipApi.offers()) });
  return (
    <>
      {data
        ?.filter((o) => o.toUserId === user?.userId)
        .map((offer) => <OfferCard key={offer.organizationId} offer={offer} />)}
    </>
  );
};

const OfferCard: React.FC<{ offer: OwnershipOfferDto }> = ({ offer }) => {
  const { refreshData } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [accepting, setAccepting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const decline = useMutation({
    mutationFn: () => ownershipApi.withdraw(offer.organizationId),
    onSuccess: () => showToast(`You declined. ${offer.fromName} is told.`, 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  return (
    <Card style={{ padding: '22px', borderColor: 'var(--accent)' }}>
      <h2>
        <KeySquare size={18} aria-hidden="true" /> Take over {offer.organizationName}?
      </h2>
      <p>
        {offer.fromName} wants to make you its owner. You can answer until {formatDate(offer.expiresAt)}.
      </p>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <Button size="sm" variant="primary" disabled={decline.isPending} onClick={() => setAccepting(true)}>
          Accept
        </Button>
        <Button size="sm" variant="secondary" disabled={decline.isPending} onClick={() => decline.mutate()}>
          Decline
        </Button>
      </div>
      {accepting && (
        <ConfirmDialog
          title={`Become the owner of ${offer.organizationName}?`}
          confirmLabel="Become the owner"
          onConfirm={async () => {
            await ownershipApi.accept(offer.organizationId);
            showToast(`You now own ${offer.organizationName}.`, 'success');
            setAccepting(false);
            await refresh();
            // The new role changes the menu, and may ask for two-step sign-in.
            await refreshData();
          }}
          onClose={() => setAccepting(false)}
        >
          <ul className="plain-points">
            <li>You get full control of all its branches, members and settings.</li>
            <li>{offer.fromName} becomes an admin.</li>
            <li>You can't delete your account while you own it, but you can hand it over again.</li>
            <li>If you don't use two-step sign-in yet, you may have to set it up now.</li>
          </ul>
        </ConfirmDialog>
      )}
    </Card>
  );
};
