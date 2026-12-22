import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, withSignal } from '../../api/client';
import { useDeskIds, useRefreshDesk } from '../circulation/desk/queries';

export type WhichBook = { bookId: string } | { editionId: string };

const transfersKey = (orgId?: string, libraryId?: string) => ['transfers', orgId, libraryId] as const;

export function useTransfers(show: 'open' | 'closed', enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...transfersKey(orgId, libraryId), show],
    queryFn: ({ signal }) => withSignal(signal, () => api.transfers.list(orgId!, libraryId!, show)),
    enabled: enabled && !!orgId && !!libraryId,
  });
}

/** Other branches with a copy to spare. */
export function useBranchAvailability(of: WhichBook, enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...transfersKey(orgId, libraryId), 'availability', of],
    queryFn: ({ signal }) => withSignal(signal, () => api.transfers.availability(orgId!, libraryId!, of)),
    enabled: enabled && !!orgId && !!libraryId,
  });
}

/** A transfer changes copies and holds as well. */
export function useRefreshTransfers() {
  const queryClient = useQueryClient();
  const { orgId, libraryId } = useDeskIds();
  const refreshDesk = useRefreshDesk();
  return () =>
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: transfersKey(orgId, libraryId) }),
      queryClient.invalidateQueries({ queryKey: ['catalog', orgId, libraryId] }),
      queryClient.invalidateQueries({ queryKey: ['book', orgId, libraryId] }),
      refreshDesk(),
    ]);
}
