import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { LibraryCardDto } from '@library/contracts';
import { BookOpen, Printer, RefreshCw } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useQueryState } from '../../lib/useQueryState';
import { useAuth } from '../../context/AuthContext';
import { BarcodeSvg } from '../labels/BarcodeSvg';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { EmptyState, ErrorState, LoadingState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { formatDate } from '../../lib/dates';
import { OpeningHoursLine } from '../opening-hours/OpeningHoursLine';

/** SVG data URL of a QR code for the card number (SVG keeps it sharp when printed). */
export async function cardQrDataUrl(cardNumber: string): Promise<string> {
  const svg = await QRCode.toString(cardNumber, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** The visual card. Also what gets printed. */
export const LibraryCardFace: React.FC<{ card: LibraryCardDto; qrSrc: string | null }> = ({ card, qrSrc }) => (
  <div className="library-card-face print-library-card" aria-label={`Library card for ${card.holderName}`}>
    <div className="library-card-top">
      <div className="library-card-brand">
        <BookOpen size={18} aria-hidden="true" />
        <span>{card.libraryName}</span>
      </div>
      <span className="library-card-kind">Library Card</span>
    </div>

    <div className="library-card-body">
      <div className="library-card-qr">
        {qrSrc ? (
          <img src={qrSrc} alt={`QR code for card number ${card.cardNumber}`} width={132} height={132} />
        ) : (
          <div className="library-card-qr-placeholder" aria-hidden="true" />
        )}
      </div>
      <div className="library-card-details">
        <div className="library-card-holder">{card.holderName}</div>
        <div className="library-card-meta">
          {card.role.charAt(0) + card.role.slice(1).toLowerCase()} · Member since {formatDate(card.memberSince)}
        </div>
        <div className="library-card-number" aria-label="Card number">
          {card.cardNumber}
        </div>
        {card.status !== 'ACTIVE' && <div className="library-card-status">Membership {card.status.toLowerCase()}</div>}
      </div>
    </div>

    {/* Code 128 for the USB/handheld scanners most desks have, which can't read QR. */}
    <div className="library-card-barcode">
      <BarcodeSvg value={card.cardNumber} height="40px" />
    </div>
  </div>
);

export const LibraryCardScreen: React.FC = () => {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;

  // null = this user has no card in this library (a manager who isn't a member).
  const { data: card, setData: setCard, query: cardQuery } = useQueryState<LibraryCardDto | null | undefined>({
    queryKey: ['libraryCard', orgId, libraryId],
    queryFn: async ({ signal }) => {
      try {
        return await withSignal(signal, () => api.libraryCard.getMine(orgId!, libraryId!));
      } catch (err) {
        if (/no library card/i.test((err as Error).message || '')) return null;
        throw err;
      }
    },
    enabled: !!orgId && !!libraryId,
    fallback: undefined,
  });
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
