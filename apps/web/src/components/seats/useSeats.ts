import { useQuery } from '@tanstack/react-query';
import { withSignal } from '../../api/client';
import { seatsApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';

export function useSeats() {
  const { orgId, libraryId } = useDeskIds();
  const key = ['seats', orgId, libraryId];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => seatsApi.get(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    refetchInterval: 60_000,
  });
  return { key, query };
}
