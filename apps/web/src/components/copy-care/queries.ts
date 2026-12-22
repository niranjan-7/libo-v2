import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyCondition, ReplacementReason } from '@library/contracts';
import { withSignal } from '../../api/client';
import { circulationKey, useDeskIds } from '../circulation/desk/queries';
import { useToast } from '../ui/Toast';

const copyCareKey = (orgId?: string, libraryId?: string) => ['copyCare', orgId, libraryId] as const;

/** One copy-care list. Everything here shares a key, so any change refreshes all of it. */
export function useCopyCare<T>(name: (string | number)[], load: (orgId: string, libraryId: string) => Promise<T>, enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...copyCareKey(orgId, libraryId), ...name],
    queryFn: ({ signal }) => withSignal(signal, () => load(orgId!, libraryId!)),
    enabled: enabled && !!orgId && !!libraryId,
  });
}

export function useRefreshCopyCare() {
  const queryClient = useQueryClient();
  const { orgId, libraryId } = useDeskIds();
  return () =>
    Promise.all(
      [copyCareKey(orgId, libraryId), circulationKey(orgId, libraryId), ['inventory', orgId, libraryId]].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

/** A change to a copy: refreshes the lists, and says what happened. */
export function useCopyCareAction() {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshCopyCare();
  const { showToast } = useToast();
  const run = async (work: (orgId: string, libraryId: string) => Promise<unknown>, done: string) => {
    await work(orgId!, libraryId!);
    showToast(done, 'success');
    void refresh();
  };
  const action = useMutation({
    mutationFn: ({ work, done }: { work: (orgId: string, libraryId: string) => Promise<unknown>; done: string }) => run(work, done),
    onError: (err: Error) => showToast(err.message || "That didn't work. Try again.", 'error'),
  });
  return {
    /** For dialogs, which show the error themselves */
    run,
    /** For plain buttons */
    start: (work: (orgId: string, libraryId: string) => Promise<unknown>, done: string) => action.mutate({ work, done }),
    isPending: action.isPending,
  };
}

export const REASONS: Record<ReplacementReason, string> = { DAMAGED: 'Damaged', LOST: 'Lost', WORN: 'Worn out' };

export const CONDITIONS: Record<CopyCondition, string> = {
  [CopyCondition.NEW]: 'New',
  [CopyCondition.GOOD]: 'Good',
  [CopyCondition.MINOR_WEAR]: 'Minor wear',
  [CopyCondition.DAMAGED]: 'Damaged',
};

