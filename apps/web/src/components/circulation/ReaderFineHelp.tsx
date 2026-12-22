import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FineDto, WaiverRequestDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/Button';
import { NoticeBox } from '../ui/Notice';
import { PromptDialog } from '../ui/PromptDialog';
import { useToast } from '../ui/Toast';
import { useDeskIds } from './desk/queries';
import { WaiverStatus } from './desk/WaiverRequestsTab';
import { myCirculationKey } from './useMyCirculation';

/** This reader's own waiver requests (staff get everyone's from the API). */
export function useMyWaiverRequests() {
  const { orgId, libraryId } = useDeskIds();
  const { user } = useAuth();
  return useQuery({
    queryKey: [...myCirculationKey(orgId, libraryId), 'waiverRequests', user?.userId],
    queryFn: ({ signal }) => withSignal(signal, () => api.fines.getWaiverRequests(orgId!, libraryId!)),
    select: (all) => all.filter((r) => r.readerUserId === user?.userId),
    enabled: !!orgId && !!libraryId,
  });
}

/** Fine events that are on now. */
export const FineEventNotices: React.FC<{ currency: string }> = ({ currency }) => {
  const { orgId, libraryId } = useDeskIds();
  const { data = [] } = useQuery({
    queryKey: [...myCirculationKey(orgId, libraryId), 'fineEvents'],
    queryFn: ({ signal }) => withSignal(signal, () => api.fines.getEvents(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  return (
    <>
      {data
        .filter((e) => e.status === 'ACTIVE')
        .map((e) => (
          <NoticeBox key={e.eventId} variant="info" title={e.name} role="note">
            {e.kind === 'READ_AWAY'
              ? `Until ${formatDate(e.endsOn)}, each book you return takes ${currency} ${e.amountPerBook} off your fines, up to ${currency} ${e.maxPerReader}.`
              : `No new late fines until ${formatDate(e.endsOn)}.`}
          </NoticeBox>
        ))}
    </>
  );
};

/** "Ask to waive" for one fine, or where an earlier request stands. */
export const AskToWaive: React.FC<{ fine: FineDto; requests: WaiverRequestDto[] }> = ({ fine, requests }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [asking, setAsking] = useState(false);
  const last = requests.find((r) => r.fineIds.includes(fine.fineId));
  if (last?.status === 'PENDING') return <span className="care-note">Waiver requested</span>;
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
        Ask to waive
      </Button>
      {asking && (
        <PromptDialog
          title="Ask for this fine to be waived"
          description="The library will look at your request and let you know."
          label="What happened?"
          multiline
          maxLength={1000}
          confirmLabel="Send request"
          onConfirm={async (message) => {
            await api.fines.requestWaiver(orgId!, libraryId!, { fineIds: [fine.fineId], message });
            showToast('Request sent. You will get a notification with the answer.', 'success');
            void queryClient.invalidateQueries({ queryKey: myCirculationKey(orgId, libraryId) });
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
};

/** What the library answered. */
export const AnsweredWaivers: React.FC<{ requests: WaiverRequestDto[]; currency: string }> = ({ requests, currency }) => {
  const answered = requests.filter((r) => r.status !== 'PENDING').slice(0, 3);
  if (answered.length === 0) return null;
  return (
    <ul aria-label="Answers to your waiver requests" className="care-history" style={{ margin: 0 }}>
      {answered.map((r) => (
        <li key={r.requestId}>
          <WaiverStatus status={r.status} />{' '}
          {r.amountWaived ? `${currency} ${r.amountWaived.toFixed(2)} taken off` : 'Your request was turned down'}
          <span className="care-note">{[formatDate(r.decidedAt), r.decisionNote].filter(Boolean).join(' · ')}</span>
        </li>
      ))}
    </ul>
  );
};
