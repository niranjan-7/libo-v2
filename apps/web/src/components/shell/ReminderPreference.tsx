import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationPreferencesDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

const CHOICES: { key: keyof NotificationPreferencesDto; label: string; description: string }[] = [
  {
    key: 'dueDateReminders',
    label: 'Due-date reminders',
    description: 'A reminder 2 days before a loan is due, and weekly while it is overdue.',
  },
  {
    key: 'wishlistAlerts',
    label: 'Want-to-read alerts',
    description: 'A message when a book on your list is back on the shelf.',
  },
];

/**
 * The reader's switches for messages they can do without. The choices apply across
 * the organization, so they're cached per organization rather than per library.
 */
export const ReminderPreference: React.FC = () => {
  const { currentOrg, currentLibrary } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const queryKey = ['notification-preferences', orgId];

  const prefs = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.notifications.getPreferences(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  });

  const save = useMutation({
    mutationFn: (change: Partial<NotificationPreferencesDto>) =>
      api.notifications.updatePreferences(orgId!, libraryId!, change),
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<NotificationPreferencesDto>(queryKey);
      queryClient.setQueryData<NotificationPreferencesDto>(queryKey, (old) => old && { ...old, ...change });
      return { previous };
    },
    onError: (err: Error, _value, context) => {
      queryClient.setQueryData(queryKey, context?.previous);
      showToast(err.message || 'Your reminder setting could not be saved', 'error');
    },
    onSuccess: (saved, change) => {
      queryClient.setQueryData(queryKey, saved);
      const changed = CHOICES.find((c) => c.key in change);
      if (changed) showToast(`${changed.label} are ${saved[changed.key] ? 'on' : 'off'}`, 'info');
    },
  });

  if (!orgId || !libraryId) return null;

  return (
    <div style={{ padding: '14px 20px', borderTop: '1px solid var(--border)', display: 'grid', gap: '12px' }}>
      {CHOICES.map(({ key, label, description }) => (
        <Switch
          key={key}
          label={label}
          description={prefs.isError ? "Your setting couldn't be loaded. Try again later." : description}
          checked={prefs.data?.[key] ?? true}
          disabled={!prefs.data || save.isPending}
          onChange={(on) => save.mutate({ [key]: on })}
        />
      ))}
    </div>
  );
};
