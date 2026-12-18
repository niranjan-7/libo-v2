import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationPreferencesDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

/**
 * The reader's switch for due-date reminders. The choice applies across the
 * organization, so it's cached per organization rather than per library.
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
    mutationFn: (dueDateReminders: boolean) =>
      api.notifications.updatePreferences(orgId!, libraryId!, { dueDateReminders }),
    onMutate: async (dueDateReminders) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<NotificationPreferencesDto>(queryKey);
      queryClient.setQueryData<NotificationPreferencesDto>(queryKey, { dueDateReminders });
      return { previous };
    },
    onError: (err: Error, _value, context) => {
      queryClient.setQueryData(queryKey, context?.previous);
      showToast(err.message || 'Your reminder setting could not be saved', 'error');
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKey, saved);
      showToast(saved.dueDateReminders ? 'Due-date reminders are on' : 'Due-date reminders are off', 'info');
    },
  });

  if (!orgId || !libraryId) return null;

  return (
    <div style={{ padding: '14px 20px', borderTop: '1px solid var(--border)' }}>
      <Switch
        label="Due-date reminders"
        description={
          prefs.isError
            ? "Your setting couldn't be loaded. Try again later."
            : 'A reminder 2 days before a loan is due, and weekly while it is overdue.'
        }
        checked={prefs.data?.dueDateReminders ?? true}
        disabled={!prefs.data || save.isPending}
        onChange={(on) => save.mutate(on)}
      />
    </div>
  );
};
