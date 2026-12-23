import React, { useState } from 'react';
import { ReservationDto, ReservationStatus } from '@library/contracts';
import { Barcode, Check, Flame } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { StatusBadge } from '../../ui/Pill';
import { EmptyState } from '../../ui/StateIndicators';
import { SectionStatus } from '../../ui/SectionStatus';
import { useCan } from '../../shell/useCan';
import { useToast } from '../../ui/Toast';
import { ReservationFilter, useDeskIds, useRefreshDesk, useReservations } from './queries';
import { readerLabel } from './readerLabel';
import { AskBranchDialog } from '../../transfers/AskBranchDialog';
import { useTransfers } from '../../transfers/queries';
import { formatDate } from '../../../lib/dates';

const th: React.CSSProperties = { padding: '12px 16px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '12px 16px' };
const chip = (background: string, color: string): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  padding: '3px 10px',
  borderRadius: '12px',
  fontSize: '11px',
  fontWeight: 700,
  background,
  color,
});

const OPEN_STATES = [ReservationStatus.WAITLISTED, ReservationStatus.ALLOCATED, ReservationStatus.READY_FOR_PICKUP];

export const ReservationsTab: React.FC<{
  onCheckoutHold: (res: ReservationDto) => void;
  initialFilter?: ReservationFilter;
}> = ({ onCheckoutHold, initialFilter = 'all' }) => {
  const [status, setStatus] = useState<ReservationFilter>(initialFilter);
  const query = useReservations(status);
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();

  const [asking, setAsking] = useState<ReservationDto | null>(null);
  const can = useCan();
  const transfers = useTransfers('open', can('CATALOG'));
  const coming = (res: ReservationDto) => transfers.data?.items.find((t) => t.reservationId === res.reservationId);

  const markReady = useMutation({
    mutationFn: (res: ReservationDto) => api.circulation.markReadyForPickup(orgId!, libraryId!, res.reservationId, {}),
    onSuccess: (_d, res) => {
      showToast(`Reservation for "${res.bookTitle}" confirmed ready. 72-hour pickup countdown started!`, 'success');
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to mark ready for pickup', 'error'),
  });

  const cancel = useMutation({
    mutationFn: (reservationId: string) => api.circulation.cancelReservation(orgId!, libraryId!, reservationId),
    onSuccess: () => {
      showToast('Reservation cancelled and copy released', 'info');
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to cancel reservation', 'error'),
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        {(['all', 'WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP'] as const).map((st) => (
          <button
            key={st}
            className={`btn ${status === st ? 'primary' : 'ghost'}`}
            style={{ fontSize: '12px', padding: '6px 12px' }}
            onClick={() => setStatus(st)}
          >
            {st === 'all' ? 'All Holds' : st.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <SectionStatus query={query} loadingMessage="Loading holds...">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState
              title="No hold reservations matching filter"
              description="Holds are created by readers when all physical copies of a title are on loan."
            />
          ) : (
            <Card style={{ padding: '0', overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ background: 'var(--canvas-subtle)', borderBottom: '1px solid var(--border)' }}>
                      <th style={th}>Title / Edition</th>
                      <th style={th}>Reader</th>
                      <th style={th}>Hold Queue State</th>
                      <th style={th}>Assigned Copy</th>
                      <th style={th}>Countdown / Created</th>
                      <th style={{ ...th, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((res) => {
                      const isReady = res.status === ReservationStatus.READY_FOR_PICKUP;
                      const isAllocated = res.status === ReservationStatus.ALLOCATED;
                      const isWaitlisted = res.status === ReservationStatus.WAITLISTED;
                      const hoursLeft = res.pickupDeadlineAt
                        ? Math.max(0, Math.round((new Date(res.pickupDeadlineAt).getTime() - Date.now()) / 3_600_000))
                        : null;
                      const busy =
                        (markReady.isPending && markReady.variables?.reservationId === res.reservationId) ||
                        (cancel.isPending && cancel.variables === res.reservationId);
                      return (
                        <tr key={res.reservationId} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={td}>
                            <div style={{ fontWeight: 700 }}>{res.bookTitle}</div>
                            <div style={{ color: 'var(--muted)', fontSize: '12px' }}>{res.editionLabel}</div>
                          </td>
                          <td style={td}>
                            <div style={{ fontWeight: 600 }} title={res.readerUserId}>
                              {readerLabel(res)}
                            </div>
                          </td>
                          <td style={td}>
                            {isReady && (
                              <span style={chip('var(--status-warning-bg)', 'var(--status-warning-text)')}>
                                <Flame size={12} /> Ready on Hold Shelf
                              </span>
                            )}
                            {isAllocated && (
                              <span style={chip('var(--status-info-bg)', 'var(--status-info-text)')}>
                                <Check size={12} /> Allocated (Physical copy ready)
                              </span>
                            )}
                            {isWaitlisted && (
                              <span style={chip('var(--canvas-subtle)', 'var(--muted)')}>
                                Waitlist Position #{res.queuePosition || 1}
                              </span>
                            )}
                            {!OPEN_STATES.includes(res.status) && <StatusBadge status={res.status} />}
                          </td>
                          <td style={td}>
                            {res.assignedBarcode ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', fontWeight: 600 }}>
                                <Barcode size={14} color="var(--accent-text)" />
                                {res.assignedBarcode}
                              </div>
                            ) : (
                              <span style={{ color: 'var(--muted)', fontSize: '12px' }}>
                                {!coming(res)
                                  ? 'Pending return'
                                  : coming(res)!.status === 'IN_TRANSIT'
                                    ? `On its way from ${coming(res)!.branchName}`
                                    : `Asked ${coming(res)!.branchName}`}
                              </span>
                            )}
                          </td>
                          <td style={td}>
                            {isReady && hoursLeft !== null && (
                              <div
                                style={{
                                  fontWeight: 700,
                                  color: hoursLeft <= 12 ? 'var(--status-danger-text)' : 'var(--status-warning-text)',
                                }}
                              >
                                {hoursLeft > 0 ? `${hoursLeft} hours left` : 'EXPIRED'}
                              </div>
                            )}
                            <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                              Requested {formatDate(res.createdAt)}
                            </div>
                          </td>
                          <td style={{ ...td, textAlign: 'right' }}>
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                              {can('CATALOG') && isWaitlisted && !!transfers.data?.branches.length && !coming(res) && (
                                <Button size="sm" variant="secondary" onClick={() => setAsking(res)}>
                                  Other branches
                                </Button>
                              )}
                              {isAllocated && (
                                <Button size="sm" variant="primary" disabled={busy} onClick={() => markReady.mutate(res)}>
                                  Confirm Ready (Start 72h)
                                </Button>
                              )}
                              {can('CHECKOUT') && isReady && res.assignedBarcode && (
                                <Button size="sm" variant="primary" onClick={() => onCheckoutHold(res)}>
                                  Checkout Now
                                </Button>
                              )}
                              {can('CHECKOUT') && OPEN_STATES.includes(res.status) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => {
                                    if (confirm('Cancel this reservation? Any allocated copy will be released.')) {
                                      cancel.mutate(res.reservationId);
                                    }
                                  }}
                                >
                                  Cancel
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )
        }
      </SectionStatus>
      {asking && (
        <AskBranchDialog
          of={{ editionId: asking.editionId }}
          title={asking.bookTitle}
          reservationId={asking.reservationId}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
};
