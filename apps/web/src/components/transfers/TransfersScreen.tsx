import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ReceiveTransferResponse, TransferBranchDto, TransferDto, TransferStatus } from '@library/contracts';
import { Printer, Send } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { CareTable, CopyCell } from '../copy-care/CareTable';
import { CopyLabelsDialog } from '../labels/CopyLabelsDialog';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { Pill, PillVariant } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { useRefreshTransfers, useTransfers } from './queries';

const STATUSES: Record<TransferStatus, { label: string; color: PillVariant }> = {
  REQUESTED: { label: 'Asked for', color: 'yellow' },
  IN_TRANSIT: { label: 'On its way', color: 'blue' },
  RECEIVED: { label: 'Received', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'neutral' },
};

/** Copies this branch is getting from, or giving to, the organization's other branches. */
export const TransfersScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { currentLibrary } = useAuth();
  const { showToast } = useToast();
  const refresh = useRefreshTransfers();
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const query = useTransfers(show);
  const [pushing, setPushing] = useState(false);
  const [sending, setSending] = useState<TransferDto | null>(null);
  const [receiving, setReceiving] = useState<TransferDto | null>(null);
  const [cancelling, setCancelling] = useState<TransferDto | null>(null);
  const [received, setReceived] = useState<ReceiveTransferResponse | null>(null);
  const [printing, setPrinting] = useState(false);

  const run = async (work: Promise<unknown>, done: string) => {
    await work;
    showToast(done, 'success');
    refresh();
  };
  const branches = query.data?.branches ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="page-head">
        <div>
          <h1>Branch Transfers</h1>
          <p>Move copies between branches. To ask for one, open the book or a waiting hold and choose another branch.</p>
        </div>
        {branches.length > 0 && (
          <div className="head-actions">
            <Button variant="primary" iconLeft={<Send size={14} />} onClick={() => setPushing(true)}>
              Send a copy
            </Button>
          </div>
        )}
      </div>

      {received && (
        <div role="status" className="event-form" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ flex: '1 1 260px', fontSize: '14px' }}>
            <strong>{received.transfer.bookTitle}</strong> is now{' '}
            {received.onHold ? 'set aside for the next reader waiting. Confirm it on the Holds tab.' : `on shelf ${received.shelfCode}.`}{' '}
            Its shelf label needs replacing.
          </span>
          <Button size="sm" variant="secondary" iconLeft={<Printer size={14} />} onClick={() => setPrinting(true)}>
            Print label
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setReceived(null)}>
            Done
          </Button>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px' }}>
        {(['open', 'closed'] as const).map((s) => (
          <Button key={s} size="sm" variant={show === s ? 'primary' : 'ghost'} aria-pressed={show === s} onClick={() => setShow(s)}>
            {s === 'open' ? 'Open' : 'Closed'}
          </Button>
        ))}
      </div>

      <SectionStatus query={query} loadingMessage="Loading transfers...">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState
              title={show === 'open' ? 'Nothing is on the move' : 'No finished transfers yet'}
              description={
                branches.length === 0
                  ? 'Transfers need a second branch in your organization.'
                  : 'Copies asked for or sent between branches show here.'
              }
            />
          ) : (
            <CareTable headings={['Copy', 'Branch', 'Status', 'Updated', show === 'open' ? 'Next step' : 'Outcome']}>
              {items.map((t) => {
                const incoming = t.direction === 'IN';
                return (
                  <tr key={t.transferId}>
                    <CopyCell title={t.bookTitle} barcode={t.barcode ?? t.editionLabel} />
                    <td>
                      {incoming ? 'From' : 'To'} <strong>{t.branchName}</strong>
                      {t.reservationId && <div className="care-note">For a hold</div>}
                      {t.note && <div className="care-note">{t.note}</div>}
                    </td>
                    <td>
                      <Pill variant={STATUSES[t.status].color}>{STATUSES[t.status].label}</Pill>
                    </td>
                    <td>{formatDate(t.updatedAt)}</td>
                    <td>
                      {show === 'closed' ? (
                        t.cancelReason
                      ) : (
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                          {!incoming && t.status === 'REQUESTED' && (
                            <Button size="sm" variant="primary" onClick={() => setSending(t)}>
                              Send
                            </Button>
                          )}
                          {incoming && t.status === 'IN_TRANSIT' && (
                            <Button size="sm" variant="primary" onClick={() => setReceiving(t)}>
                              Receive
                            </Button>
                          )}
                          {incoming && t.status === 'REQUESTED' && <span className="care-note">Waiting for them to send it</span>}
                          {!incoming && t.status === 'IN_TRANSIT' && <span className="care-note">Waiting for them to receive it</span>}
                          {(t.status === 'REQUESTED' || !incoming) && (
                            <Button size="sm" variant="ghost" onClick={() => setCancelling(t)}>
                              {t.status === 'IN_TRANSIT' ? 'Take back' : 'Cancel'}
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </CareTable>
          )
        }
      </SectionStatus>

      {pushing && (
        <SendCopyDialog
          branches={branches}
          onSend={(barcode, toLibraryId, note) =>
            run(
              api.transfers.sendCopy(orgId!, libraryId!, { barcode, toLibraryId, note: note || undefined }),
              `${barcode} is on its way to ${branches.find((b) => b.libraryId === toLibraryId)?.name}.`,
            )
          }
          onClose={() => setPushing(false)}
        />
      )}
      {sending && (
        <PromptDialog
          title={`Send "${sending.bookTitle}"`}
          description={`${sending.editionLabel} edition, to ${sending.branchName}. Take a copy off the shelf and scan it.`}
          label="Copy's barcode"
          scanLabel="Scan the copy's barcode with the camera"
          maxLength={100}
          confirmLabel="Send copy"
          onConfirm={(barcode) =>
            run(api.transfers.send(orgId!, libraryId!, sending.transferId, barcode), `${barcode} is on its way to ${sending.branchName}.`)
          }
          onClose={() => setSending(null)}
        />
      )}
      {receiving && (
        <ReceiveDialog
          transfer={receiving}
          onReceived={(result) => {
            setReceived(result);
            setReceiving(null);
            refresh();
          }}
          onClose={() => setReceiving(null)}
        />
      )}
      {cancelling && (
        <PromptDialog
          title={cancelling.status === 'IN_TRANSIT' ? 'Take this copy back' : 'Cancel this request'}
          description={
            cancelling.status === 'IN_TRANSIT' ? `${cancelling.barcode} goes back on its own shelf here.` : cancelling.bookTitle
          }
          label="Why?"
          hint={`${cancelling.branchName} sees this`}
          confirmLabel={cancelling.status === 'IN_TRANSIT' ? 'Take back' : 'Cancel request'}
          onConfirm={(reason) => run(api.transfers.cancel(orgId!, libraryId!, cancelling.transferId, reason), 'Transfer cancelled.')}
          onClose={() => setCancelling(null)}
        />
      )}
      <CopyLabelsDialog
        isOpen={printing}
        onClose={() => setPrinting(false)}
        labels={received ? [{ barcode: received.barcode, title: received.transfer.bookTitle, location: received.shelfCode }] : []}
        libraryName={currentLibrary?.name}
      />
    </div>
  );
};

const SendCopyDialog: React.FC<{
  branches: TransferBranchDto[];
  onSend: (barcode: string, toLibraryId: string, note: string) => Promise<unknown>;
  onClose: () => void;
}> = ({ branches, onSend, onClose }) => {
  const [to, setTo] = useState(branches[0]?.libraryId ?? '');
  const [note, setNote] = useState('');
  return (
    <PromptDialog
      title="Send a copy to another branch"
      description="It belongs to that branch once they receive it."
      label="Copy's barcode"
      scanLabel="Scan the copy's barcode with the camera"
      maxLength={100}
      confirmLabel="Send copy"
      onConfirm={(barcode) => onSend(barcode, to, note.trim())}
      onClose={onClose}
    >
      <FormField label="To" htmlFor="send-to">
        <Select
          id="send-to"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          options={branches.map((b) => ({ value: b.libraryId, label: b.name }))}
        />
      </FormField>
      <FormField label="Note" hint="Optional" htmlFor="send-note">
        <TextInput id="send-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </PromptDialog>
  );
};

const ReceiveDialog: React.FC<{
  transfer: TransferDto;
  onReceived: (result: ReceiveTransferResponse) => void;
  onClose: () => void;
}> = ({ transfer, onReceived, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const [shelfId, setShelfId] = useState('');
  const [barcode, setBarcode] = useState('');
  const shelves = useQuery({
    queryKey: ['shelves', orgId, libraryId],
    queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getShelves(orgId!, libraryId!)),
  });
  const receive = useMutation({
    mutationFn: () =>
      api.transfers.receive(orgId!, libraryId!, transfer.transferId, { shelfId, barcode: barcode.trim() || undefined }),
    onSuccess: onReceived,
  });
  return (
    <Dialog isOpen onClose={onClose} title={`Receive "${transfer.bookTitle}"`} description={`${transfer.barcode}, from ${transfer.branchName}`}>
      <SectionStatus query={shelves} loadingMessage="Loading shelves...">
        {(options) =>
          options.length === 0 ? (
            <p style={{ margin: 0, fontSize: '14px' }}>This branch has no shelves yet. Add one on the floor plan first.</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                receive.mutate();
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <FormField label="Its shelf here" htmlFor="receive-shelf">
                <Select
                  id="receive-shelf"
                  value={shelfId}
                  onChange={(e) => setShelfId(e.target.value)}
                  options={[
                    { value: '', label: 'Choose a shelf' },
                    ...options.map((s) => ({ value: s.locationId, label: `${s.code} · ${s.name}` })),
                  ]}
                />
              </FormField>
              <FormField label="New barcode" hint="Only if a copy here already has the same one" htmlFor="receive-barcode">
                <TextInput id="receive-barcode" value={barcode} maxLength={100} onChange={(e) => setBarcode(e.target.value)} />
              </FormField>
              {receive.isError && (
                <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
                  {(receive.error as Error).message}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <Button type="button" variant="secondary" onClick={onClose}>
                  Go back
                </Button>
                <Button type="submit" variant="primary" disabled={!shelfId || receive.isPending}>
                  {receive.isPending ? 'Saving...' : 'Receive copy'}
                </Button>
              </div>
            </form>
          )
        }
      </SectionStatus>
    </Dialog>
  );
};
