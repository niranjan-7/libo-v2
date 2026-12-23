import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationDto } from '@library/contracts';
import { ArrowRight, Bell, X } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { useModalFocus } from '../ui/useModalFocus';
import { paths } from './navigation';
import { ReminderPreference } from './ReminderPreference';
import { formatDate, formatTime } from '../../lib/dates';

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

/** Where a notification should take the user, or null if it has no destination. */
export function notificationTarget(n: NotificationDto, fallbackLibraryId?: string): string | null {
  if (n.eventType === 'OWNERSHIP_OFFERED') return paths.account;
  if (n.eventType === 'OWNERSHIP_DECLINED') return paths.organization;
  const libraryId = n.libraryId || n.payload?.libraryId || fallbackLibraryId;
  if (!libraryId) return null;
  if (n.eventType === 'READER_ACCESS_REQUEST_PENDING') {
    const highlight = n.payload?.requestId ? `&highlight=${encodeURIComponent(n.payload.requestId)}` : '';
    return `${paths.librarySection(libraryId, 'members')}?tab=requests${highlight}`;
  }
  if (n.eventType.startsWith('EVENT_')) return paths.librarySection(libraryId, 'events');
  if (n.eventType === 'CHALLENGE_COMPLETED') return paths.community(libraryId, 'challenges');
  if (n.eventType === 'YEAR_REVIEW_READY') return `${paths.librarySection(libraryId, 'reading')}?view=review`;
  if (n.eventType.startsWith('SHIFT_')) return `${paths.librarySection(libraryId, 'events')}?tab=shifts`;
  if (n.eventType.startsWith('DONATION_')) {
    return n.payload?.bookId ? paths.book(libraryId, n.payload.bookId) : `${paths.librarySection(libraryId, 'suggestions')}?show=donations`;
  }
  // About a child's card, or being linked to one
  if (n.payload?.childUserId || n.eventType === 'FAMILY_LINKED') return paths.librarySection(libraryId, 'family');
  // Where a quote or note can be kept
  if (n.eventType === 'LOAN_RETURNED' && n.payload?.bookId) return paths.book(libraryId, n.payload.bookId);
  if (/^(LOAN_|RESERVATION_|FINE_|WALLET_)/.test(n.eventType)) {
    return paths.librarySection(libraryId, 'my-loans');
  }
  if (n.eventType === 'WISHLIST_BOOK_AVAILABLE' && n.payload?.bookId) return paths.book(libraryId, n.payload.bookId);
  if (n.eventType.startsWith('TRANSFER_')) return paths.librarySection(libraryId, 'transfers');
  if (n.eventType.startsWith('SUGGESTION_')) {
    if (n.payload?.bookId) return paths.book(libraryId, n.payload.bookId);
    return `${paths.librarySection(libraryId, 'suggestions')}${n.eventType === 'SUGGESTION_DECLINED' ? '?show=closed' : ''}`;
  }
  if (n.eventType.startsWith('FOUND_ITEM_')) return paths.librarySection(libraryId, 'lost-found');
  if (n.eventType === 'FEEDBACK_ANSWERED') return paths.librarySection(libraryId, 'feedback');
  if (n.eventType === 'MEMBERSHIP_ENDING') return paths.librarySection(libraryId, 'card');
  if (n.eventType === 'NOTICE_POSTED') return paths.library(libraryId);
  if (n.eventType === 'SAVED_SEARCH_MATCH') {
    if (n.payload?.bookId) return paths.book(libraryId, n.payload.bookId);
    return n.payload?.search ? paths.catalogSearch(libraryId, n.payload.search) : paths.savedSearches(libraryId);
  }
  return paths.librarySection(libraryId, 'catalog');
}

interface NotificationsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  model: ReturnType<typeof useNotifications>;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({ isOpen, onClose, model }) => {
  const navigate = useNavigate();
  const { currentLibrary } = useAuth();
  const { showToast } = useToast();
  const { notifications, unreadCount, markAsRead, markAllAsRead } = model;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(panelRef, isOpen);

  if (!isOpen) return null;

  const handleClick = (n: NotificationDto) => {
    if (!n.readAt) markAsRead(n.notificationId);
    onClose();
    const target = notificationTarget(n, currentLibrary?.libraryId);
    if (!target) return;
    navigate(target);
    if (n.eventType === 'READER_ACCESS_REQUEST_PENDING') {
      showToast('Opening Reader Access Requests for review & approval.', 'info');
    } else if (n.eventType === 'ACCESS_REQUEST_APPROVED') {
      showToast('Your reader access request was approved! Welcome.', 'success');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        justifyContent: 'flex-end',
        background: 'rgba(0,0,0,0.4)',
      }}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        style={{
          outline: 'none',
          width: '100%',
          maxWidth: '420px',
          height: '100%',
          background: 'var(--canvas)',
          borderLeft: '1px solid var(--border)',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: 'var(--shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Bell size={18} color="var(--accent-text)" />
            <span style={{ fontWeight: 700, fontSize: '15px' }}>Notifications</span>
            {unreadCount > 0 && (
              <span className="pill blue" style={{ fontSize: '10px' }}>
                {unreadCount} new
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {unreadCount > 0 && (
              <button onClick={markAllAsRead} className="btn" style={{ fontSize: '11px', padding: '4px 8px' }}>
                Mark all read
              </button>
            )}
            <button onClick={onClose} className="icon-btn" aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {notifications.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 10px', color: 'var(--muted)' }}>
              <Bell size={32} style={{ margin: '0 auto 12px', opacity: 0.3 }} />
              <div style={{ fontWeight: 600 }}>No notifications yet</div>
              <div style={{ fontSize: '12px', marginTop: '4px' }}>
                Loan due dates, hold pickup updates, and fines will appear here.
              </div>
            </div>
          ) : (
            notifications.map((n) => {
              const isUnread = !n.readAt;
              return (
                <button
                  type="button"
                  key={n.notificationId}
                  onClick={() => handleClick(n)}
                  className="notification-item-card"
                  style={{
                    textAlign: 'left',
                    font: 'inherit',
                    color: 'inherit',
                    width: '100%',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    border: '1px solid',
                    borderColor: isUnread ? 'var(--accent)' : 'var(--border)',
                    background: isUnread ? 'var(--canvas-subtle)' : 'var(--surface)',
                    cursor: 'pointer',
                    transition: 'all 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
                    position: 'relative',
                    boxShadow: isUnread ? '0 2px 10px color-mix(in srgb, var(--accent) 14%, transparent)' : 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ fontWeight: isUnread ? 700 : 600, fontSize: '13px', color: isUnread ? 'var(--fg)' : 'var(--text)' }}>
                      {n.title}
                    </div>
                    {isUnread && (
                      <span
                        style={{
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          background: 'var(--accent)',
                          display: 'inline-block',
                          marginTop: '4px',
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '4px', lineHeight: 1.4 }}>{n.body}</div>
                  <div
                    style={{
                      fontSize: '10px',
                      color: 'var(--muted)',
                      marginTop: '8px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '6px',
                    }}
                  >
                    <span>
                      {formatDate(n.createdAt)}{' '}
                      {formatTime(n.createdAt)}
                    </span>
                    <span style={{ fontFamily: 'monospace', textTransform: 'uppercase', opacity: 0.8 }}>{n.eventType}</span>
                  </div>
                  {n.eventType === 'READER_ACCESS_REQUEST_PENDING' && (
                    <div style={{ marginTop: '10px', display: 'flex', justifyContent: 'flex-end' }}>
                      <span
                        className="pill blue"
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '4px 10px',
                        }}
                      >
                        Review & Approve <ArrowRight size={11} />
                      </span>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
        <ReminderPreference />
      </div>
    </div>
  );
};
