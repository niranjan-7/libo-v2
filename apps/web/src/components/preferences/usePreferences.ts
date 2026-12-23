import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPreferences } from '@library/contracts';
import { withSignal } from '../../api/client';
import { preferencesApi } from '../../api/insight';

const KEY = ['account', 'preferences'];

/** The signed-in person's own settings, which follow them to every device. A change shows at once. */
export function usePreferences() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => withSignal(signal, () => preferencesApi.get()),
    staleTime: 5 * 60_000,
  });
  const change = useMutation({
    mutationFn: preferencesApi.save,
    onMutate: async (next: UserPreferences) => {
      await queryClient.cancelQueries({ queryKey: KEY });
      const before = queryClient.getQueryData<UserPreferences>(KEY);
      queryClient.setQueryData<UserPreferences>(KEY, { ...before, ...next });
      return before;
    },
    onSuccess: (saved) => queryClient.setQueryData(KEY, saved),
    onError: (_err, _next, before) => queryClient.setQueryData(KEY, before),
  });
  return { preferences: query.data, save: change.mutate, isSaving: change.isPending, error: change.error as Error | null };
}
