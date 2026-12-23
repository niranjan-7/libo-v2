import { useQuery } from '@tanstack/react-query';
import { withSignal } from '../../api/client';
import { deskOptionsApi } from '../../api/insight';
import { useDeskIds } from '../circulation/desk/queries';

export const deskOptionsKey = (orgId?: string, libraryId?: string) => ['deskOptions', orgId, libraryId];

export function useDeskOptions(enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: deskOptionsKey(orgId, libraryId),
    queryFn: ({ signal }) => withSignal(signal, () => deskOptionsApi.get(orgId!, libraryId!)),
    enabled: enabled && !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  });
}
