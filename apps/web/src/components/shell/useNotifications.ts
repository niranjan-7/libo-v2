import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';

type NotificationsResponse = { items: NotificationDto[]; total: number; unreadCount: number };

/**
 * The signed-in user's notifications for the current library, refreshed every 20 s
 * while the tab is visible (polling pauses in background tabs and while offline).
 */
export function useNotifications() {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const queryKey = ['notifications', orgId, libraryId];

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.notifications.getMyNotifications(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    // A background poll failing is not worth an error; the connection bar covers outages.
    retry: false,
  });

  const notifications = query.data?.items ?? [];
  const unreadCount = query.data?.unreadCount ?? 0;

  const markRead = (ids: string[] | 'all') =>
    queryClient.setQueryData<NotificationsResponse>(queryKey, (prev) => {
      if (!prev) return prev;
      const now = new Date().toISOString();
      const items = prev.items.map((n) => (ids === 'all' || ids.includes(n.notificationId) ? { ...n, readAt: n.readAt ?? now } : n));
      return { ...prev, items, unreadCount: items.filter((n) => !n.readAt).length };
    });

  const markAsRead = async (id: string) => {
    if (!orgId || !libraryId) return;
    try {
      await api.notifications.markAsRead(orgId, libraryId, id);
      markRead([id]);
    } catch (err: any) {
      showToast(err.message || 'Failed to mark notification as read', 'error');
    }
  };

  const markAllAsRead = async () => {
    if (!orgId || !libraryId) return;
    try {
      await api.notifications.markAllAsRead(orgId, libraryId);
      markRead('all');
      showToast('All notifications marked as read', 'info');
    } catch (err: any) {
      showToast(err.message || 'Failed to mark all as read', 'error');
    }
  };

  return { notifications, unreadCount, markAsRead, markAllAsRead };
}
