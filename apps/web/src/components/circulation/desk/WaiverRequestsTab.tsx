import React, { useState } from 'react';
import { DecideWaiverRequest, OrgRole, WaiverRequestDto, WaiverRequestStatus } from '@library/contracts';
import { UseQueryResult } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';
import { formatDate } from '../../../lib/dates';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { FormField, Select, TextInput } from '../../ui/Input';
import { Pill, PillVariant } from '../../ui/Pill';
import { PromptDialog } from '../../ui/PromptDialog';
import { SectionStatus } from '../../ui/SectionStatus';
import { EmptyState } from '../../ui/StateIndicators';
import { useToast } from '../../ui/Toast';
import { useDeskIds, useRefreshDesk } from './queries';

const STATUSES: Record<WaiverRequestStatus, { label: string; color: PillVariant }> = {
  PENDING: { label: 'Waiting', color: 'yellow' },
  APPROVED: { label: 'Waived', color: 'green' },
  PARTLY_APPROVED: { label: 'Partly waived', color: 'blue' },
  REJECTED: { label: 'Not waived', color: 'neutral' },
};

export const WaiverStatus: React.FC<{ status: WaiverRequestStatus }> = ({ status }) => (
  <Pill variant={STATUSES[status].color}>{STATUSES[status].label}</Pill>
);

/** Readers asking for fines to be waived. */
export const WaiverRequestsTab: React.FC<{ query: UseQueryResult<WaiverRequestDto[]>; currency: string }> = ({ query, currency }) => {
  const { currentRole } = useAuth();
  const mayDecide = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  const [answering, setAnswering] = useState<WaiverRequestDto | null>(null);

  return (
    <>
      <SectionStatus query={query} loadingMessage="Loading waiver requests...">
        {(items) =>
          items.length === 0 ? (
            <EmptyState title="No waiver requests" description="Readers can ask for a fine to be waived from My Loans." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {items.map((r) => (
                <Card key={r.requestId} style={{ padding: '16px 18px', display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 300px' }}>
                    <strong>{r.readerName ?? 'Reader'}</strong> <WaiverStatus status={r.status} />
                    <p style={{ margin: '6px 0', fontSize: '14px', overflowWrap: 'anywhere' }}>{r.message}</p>
                    <div className="care-note">
                      {[
                        `Asked ${formatDate(r.createdAt)}`,
                        r.fineIds.length > 1 && `${r.fineIds.length} fines`,
                        r.bookTitles.join(', '),
                        r.amountWaived ? `${currency} ${r.amountWaived.toFixed(2)} waived` : null,
                        r.decisionNote,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  {r.status === 'PENDING' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <strong>
                        {currency} {r.outstanding.toFixed(2)}
                      </strong>
                      {mayDecide ? (
                        <Button size="sm" variant="primary" onClick={() => setAnswering(r)}>
                          Answer
                        </Button>
                      ) : (
                        <span className="care-note">Waiting for an owner or admin</span>
                      )}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )
        }
      </SectionStatus>
      {answering && <AnswerDialog request={answering} currency={currency} onClose={() => setAnswering(null)} />}
    </>
  );
};

const AnswerDialog: React.FC<{ request: WaiverRequestDto; currency: string; onClose: () => void }> = ({ request, currency, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [decision, setDecision] = useState<DecideWaiverRequest['decision']>('APPROVE');
  const [amount, setAmount] = useState('');
  return (
    <PromptDialog
      title="Answer this request"
      description={`${request.readerName ?? 'The reader'}: "${request.message}"`}
      label={decision === 'REJECT' ? 'Why? The reader will see this' : 'Message to the reader (optional)'}
      optional={decision !== 'REJECT'}
      confirmLabel="Send answer"
      onConfirm={async (note) => {
        await api.fines.decideWaiverRequest(orgId!, libraryId!, request.requestId, {
          decision,
          note: note || undefined,
          ...(decision === 'PARTLY_APPROVE' ? { amount: Number(amount) } : {}),
        });
        showToast('Answer sent to the reader.', 'success');
        void refresh();
      }}
      onClose={onClose}
    >
      <FormField label="Decision" htmlFor="waiver-decision">
        <Select
          id="waiver-decision"
          value={decision}
          onChange={(e) => setDecision(e.target.value as DecideWaiverRequest['decision'])}
          options={[
            { value: 'APPROVE', label: `Waive all ${currency} ${request.outstanding.toFixed(2)}` },
            { value: 'PARTLY_APPROVE', label: 'Waive part of it' },
            { value: 'REJECT', label: "Don't waive it" },
          ]}
        />
      </FormField>
      {decision === 'PARTLY_APPROVE' && (
        <FormField label={`Amount to waive (${currency})`} htmlFor="waiver-amount">
          <TextInput
            id="waiver-amount"
            type="number"
            required
            min={0.01}
            max={request.outstanding}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </FormField>
      )}
    </PromptDialog>
  );
};
