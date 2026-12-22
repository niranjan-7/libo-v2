import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ReservationStatus } from '@library/contracts';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { queueText } from './holdWait';
import { myCirculationKey } from './useMyCirculation';

/** Places a hold on an edition, says how it went, and refreshes what shows it. */
export function usePlaceHold() {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  return useMutation({
    mutationFn: ({ editionId }: { editionId: string; title: string }) =>
      api.circulation.createReservation(orgId!, libraryId!, { editionId }),
    onSuccess: (hold, { title }) => {
      if (hold.status === ReservationStatus.WAITLISTED) {
        const place = queueText(hold);
        showToast(`Hold placed for ${title}. ${place ? `${place}.` : "You're on the waitlist."}`, 'info');
      } else {
        showToast(`Hold placed for ${title}. A copy is being set aside; we'll tell you when it's ready.`, 'success');
      }
      queryClient.invalidateQueries({ queryKey: myCirculationKey(orgId, libraryId) });
      queryClient.invalidateQueries({ queryKey: ['wishlist', orgId, libraryId] });
      queryClient.invalidateQueries({ queryKey: ['catalog', orgId, libraryId] });
      queryClient.invalidateQueries({ queryKey: ['book', orgId, libraryId] });
    },
    onError: (err: Error) => showToast(err.message || 'Failed to place reservation hold', 'error'),
  });
}
