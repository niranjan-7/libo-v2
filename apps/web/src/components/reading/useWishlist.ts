import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WishlistItemDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';

/** The reader's want-to-read list in the open library, and adding to or removing from it. */
export function useWishlist() {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const queryKey = ['wishlist', orgId, libraryId];

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.wishlist.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });

  const toggle = useMutation({
    mutationFn: ({ bookId, listed }: { bookId: string; title: string; listed: boolean }) =>
      listed ? api.wishlist.remove(orgId!, libraryId!, bookId) : api.wishlist.add(orgId!, libraryId!, bookId),
    onSuccess: async (_result, { bookId, title, listed }) => {
      if (listed) {
        queryClient.setQueryData<WishlistItemDto[]>(queryKey, (old) => old?.filter((i) => i.bookId !== bookId));
      }
      showToast(listed ? `Removed ${title} from your list` : `Added ${title} to your want-to-read list`, 'success');
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (err: Error) => showToast(err.message || "Your list couldn't be changed", 'error'),
  });

  return { query, toggle, has: (bookId: string) => !!query.data?.some((i) => i.bookId === bookId) };
}
