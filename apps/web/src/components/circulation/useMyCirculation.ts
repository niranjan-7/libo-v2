import { useQuery } from '@tanstack/react-query';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

/** Everything on My Loans starts with this key, so one invalidate refreshes it. */
export const myCirculationKey = (orgId?: string, libraryId?: string) => ['myCirculation', orgId, libraryId] as const;

/** The signed-in reader's loans and holds in the open library. */
export function useMyCirculation() {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  return useQuery({
    queryKey: [...myCirculationKey(orgId, libraryId), 'loans'],
    queryFn: ({ signal }) => withSignal(signal, () => api.circulation.getMyCirculation(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
}
