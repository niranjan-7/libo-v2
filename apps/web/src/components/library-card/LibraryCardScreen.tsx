import React, { useEffect, useState } from 'react';
import { LibraryCardDto } from '@library/contracts';
import { Printer, RefreshCw } from 'lucide-react';
import { api } from '../../api/client';
import { useQueryState } from '../../lib/useQueryState';
import { useAuth } from '../../context/AuthContext';
import { cardQrDataUrl } from './cardQr';
import { LibraryCardFace } from './LibraryCardFace';
import { fetchCard, libraryCardKey, savedCards, useKeepCardForOffline } from './savedCards';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { formatDate } from '../../lib/dates';
import { MyPlanCard } from '../plans/MyPlanCard';
import { OpeningHoursLine } from '../opening-hours/OpeningHoursLine';

export const LibraryCardScreen: React.FC = () => {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;

  useKeepCardForOffline(orgId, libraryId);
  // Until the card loads (or while it can't), show the copy kept on this device.
  const [saved] = useState(() => (libraryId ? savedCards()[libraryId]?.card : undefined));
  const { data: loadedCard, setData: setCard, query: cardQuery } = useQueryState<LibraryCardDto | null | undefined>({
    queryKey: libraryCardKey(orgId, libraryId),
    queryFn: ({ signal }) => fetchCard(orgId!, libraryId!, signal),
    enabled: !!orgId && !!libraryId,
    fallback: undefined,
  });
  const card = loadedCard === undefined ? saved : loadedCard;
  const state: 'loading' | 'ready' | 'none' | 'error' =
    card === undefined ? (cardQuery.isError ? 'error' : 'loading') : card === null ? 'none' : 'ready';
  const error = cardQuery.error?.message || 'Could not load your library card.';
  const load = () => cardQuery.refetch();
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [confirmReissue, setConfirmReissue] = useState(false);
  const [reissuing, setReissuing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setQrSrc(null);
    if (card) {
      cardQrDataUrl(card.cardNumber)
        .then((src) => !cancelled && setQrSrc(src))
        .catch(() => !cancelled && setQrSrc(null));
    }
    return () => {
      cancelled = true;
    };
  }, [card]);

  const handleReissue = async () => {
    if (!orgId || !libraryId) return;
    setReissuing(true);
    try {
      const fresh = await api.libraryCard.reissueMine(orgId, libraryId);
      setCard(fresh);
      setConfirmReissue(false);
      showToast('New card issued. Your old card number no longer works.', 'success');
    } catch (err: any) {
      showToast(err.message || 'Could not reissue your card.', 'error');
    } finally {
      setReissuing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div className="page-head">
        <div style={{ flex: 1 }}>
          <h1>My Library Card</h1>
          <p>Show this at the circulation desk. Staff scan the QR code or barcode (or type the number) to find your account.</p>
          <OpeningHoursLine />
        </div>
        {state === 'ready' && (
          <div className="head-actions">
            <Button iconLeft={<Printer size={15} />} onClick={() => window.print()}>
              Print card
            </Button>
            <Button iconLeft={<RefreshCw size={15} />} onClick={() => setConfirmReissue(true)}>
              Lost your card?
            </Button>
          </div>
        )}
      </div>

      {state === 'loading' && <LoadingState message="Loading your library card..." />}
      {state === 'error' && <ErrorState message={error} onRetry={load} />}
      {state === 'none' && (
        <EmptyState
          title="No card for this library"
          description="Library cards belong to library members. You can manage this library, but you don't hold a membership in it, so there's no card to show."
        />
      )}
      {state === 'ready' && card && (
        <>
          <LibraryCardFace card={card} qrSrc={qrSrc} />
          <p style={{ color: 'var(--muted)', fontSize: '12px', margin: 0 }}>
            Issued {formatDate(card.issuedAt)}. This card only works at {card.libraryName}.
          </p>
          <MyPlanCard />
        </>
      )}

      <Dialog
        isOpen={confirmReissue}
        onClose={() => setConfirmReissue(false)}
        title="Issue a new card?"
        description="Your current card number will stop working straight away. Use this if your card was lost or someone else has its number."
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmReissue(false)} disabled={reissuing}>
              Keep current card
            </Button>
            <Button variant="primary" onClick={handleReissue} disabled={reissuing}>
              {reissuing ? 'Issuing...' : 'Issue new card'}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, fontSize: '13px' }}>
          Current number: <strong style={{ fontFamily: 'monospace' }}>{card?.cardNumber}</strong>
        </p>
      </Dialog>
    </div>
  );
};
