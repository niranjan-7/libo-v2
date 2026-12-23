import React, { useState } from 'react';
import { UseQueryResult } from '@tanstack/react-query';
import { OrgRole, ReplacementDto, ReplacementListResponse, ReplacementStatus } from '@library/contracts';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/dates';
import { useCirculationPolicy } from '../circulation/desk/queries';
import { Tip } from '../preferences/Tip';
import { Button } from '../ui/Button';
import { Pill, PillVariant } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { CareTable, CopyCell } from './CareTable';
import { REASONS, useCopyCare, useCopyCareAction } from './queries';

const STATUSES: Record<ReplacementStatus, { label: string; color: PillVariant }> = {
  REQUESTED: { label: 'Requested', color: 'yellow' },
  APPROVED: { label: 'Approved', color: 'blue' },
  ORDERED: { label: 'Ordered', color: 'blue' },
  RECEIVED: { label: 'Received', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'neutral' },
};

export const ReplacementsTab: React.FC<{
  open: UseQueryResult<ReplacementListResponse>;
  onSelectBook: (bookId: string) => void;
}> = ({ open, onSelectBook }) => {
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const closed = useCopyCare(['replacements', 'closed'], (o, l) => api.copyCare.getReplacements(o, l, 'closed'), show === 'closed');
  const currency = useCirculationPolicy().data?.currencyCode ?? 'INR';
  const { currentRole } = useAuth();
  const mayApprove = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  const { run, start, isPending } = useCopyCareAction();
  const [receiving, setReceiving] = useState<ReplacementDto | null>(null);
  const [cancelling, setCancelling] = useState<ReplacementDto | null>(null);

  const step = (r: ReplacementDto) => {
    if (r.status === 'REQUESTED') {
      if (!mayApprove) return <span style={{ fontSize: '12px', color: 'var(--muted)' }}>Waiting for an owner or admin</span>;
      return (
        <Button size="sm" disabled={isPending} onClick={() => start((o, l) => api.copyCare.approveReplacement(o, l, r.replacementId), 'Replacement approved.')}>
          Approve
        </Button>
      );
    }
    return (
      <>
        {r.status === 'APPROVED' && (
          <Button size="sm" disabled={isPending} onClick={() => start((o, l) => api.copyCare.orderReplacement(o, l, r.replacementId), 'Marked as ordered.')}>
            Mark ordered
          </Button>
        )}
        <Button size="sm" variant={r.status === 'ORDERED' ? 'primary' : 'secondary'} onClick={() => setReceiving(r)}>
          Received
        </Button>
      </>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          {(['open', 'closed'] as const).map((s) => (
            <Button key={s} size="sm" variant={show === s ? 'primary' : 'ghost'} aria-pressed={show === s} onClick={() => setShow(s)}>
              {s === 'open' ? 'Open' : 'Closed'}
            </Button>
          ))}
        </div>
        {open.data && open.data.openCount > 0 && (
          <span style={{ fontSize: '14px' }}>
            {open.data.openCount} open, about{' '}
            <strong>
              {currency} {open.data.openCost.toFixed(2)}
            </strong>
          </span>
        )}
      </div>
      <SectionStatus query={show === 'open' ? open : closed} loadingMessage="Loading replacements...">
        {({ items }) =>
          items.length === 0 ? (
            <><EmptyState
              title={show === 'open' ? 'Nothing to replace' : 'No closed requests yet'}
              description="Ask for a replacement when a copy comes back damaged, when a loan is lost, or from Copy Inventory."
            />
<Tip>Record a copy's condition when it comes back. Copies that keep getting worse show up under Condition alerts.</Tip></>
          ) : (
            <CareTable headings={['Copy', 'Why', 'Estimated cost', 'Status', 'Requested', show === 'open' ? 'Next step' : 'Outcome']}>
              {items.map((r) => (
                <tr key={r.replacementId}>
                  <CopyCell title={r.bookTitle} barcode={r.barcode} onOpen={() => onSelectBook(r.bookId)} />
                  <td>
                    {REASONS[r.reason]}
                    {r.notes && <div className="care-note">{r.notes}</div>}
                  </td>
                  <td>
                    {currency} {r.estimatedCost.toFixed(2)}
                  </td>
                  <td>
                    <Pill variant={STATUSES[r.status].color}>{STATUSES[r.status].label}</Pill>
                  </td>
                  <td>
                    {formatDate(r.createdAt)}
                    {r.requestedByName && <div className="care-note">{r.requestedByName}</div>}
                  </td>
                  <td>
                    {show === 'open' ? (
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {step(r)}
                        <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>
                          Cancel
                        </Button>
                      </div>
                    ) : r.newBarcode ? (
                      <>
                        New copy <span style={{ fontFamily: 'monospace' }}>{r.newBarcode}</span>
                      </>
                    ) : (
                      r.cancelReason
                    )}
                  </td>
                </tr>
              ))}
            </CareTable>
          )
        }
      </SectionStatus>

      {receiving && (
        <PromptDialog
          title="The new copy is here"
          description={`It takes over the shelf and any hold of ${receiving.barcode}, which is withdrawn.`}
          label="New copy's barcode"
          scanLabel="Scan the new copy's barcode with the camera"
          maxLength={100}
          confirmLabel="Add new copy"
          onConfirm={(barcode) =>
            run(
              (o, l) => api.copyCare.receiveReplacement(o, l, receiving.replacementId, barcode),
              `${barcode} has taken the place of ${receiving.barcode}.`,
            )
          }
          onClose={() => setReceiving(null)}
        />
      )}
      {cancelling && (
        <PromptDialog
          title="Cancel this request"
          description={`${cancelling.bookTitle} (${cancelling.barcode}) stays as it is. You can ask again later.`}
          label="Why?"
          confirmLabel="Cancel request"
          onConfirm={(reason) =>
            run((o, l) => api.copyCare.cancelReplacement(o, l, cancelling.replacementId, reason), 'Request cancelled.')
          }
          onClose={() => setCancelling(null)}
        />
      )}
    </div>
  );
};
