import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../../test/queryTestUtils';
import { ToastProvider } from '../ui/Toast';
import { ReminderPreference } from './ReminderPreference';
import { api } from '../../api/client';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { organization: { organizationId: 'org-1' } },
    currentLibrary: { libraryId: 'lib-1' },
  }),
}));

const renderSwitch = () =>
  render(
    <QueryClientProvider client={testQueryClient()}>
      <ToastProvider>
        <ReminderPreference />
      </ToastProvider>
    </QueryClientProvider>,
  );

const reminderSwitch = () => screen.getByLabelText('Due-date reminders') as HTMLInputElement;

describe('ReminderPreference', () => {
  beforeEach(() => {
    vi.spyOn(api.notifications, 'getPreferences').mockResolvedValue({ dueDateReminders: true });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the reader's saved choice and saves a change", async () => {
    const update = vi.spyOn(api.notifications, 'updatePreferences').mockResolvedValue({ dueDateReminders: false });
    renderSwitch();
    await waitFor(() => expect(reminderSwitch().disabled).toBe(false));
    expect(reminderSwitch().checked).toBe(true);

    fireEvent.click(reminderSwitch());
    await waitFor(() => expect(reminderSwitch().checked).toBe(false));
    expect(update).toHaveBeenCalledWith('org-1', 'lib-1', { dueDateReminders: false });
    expect(await screen.findByText('Due-date reminders are off')).toBeTruthy();
  });

  it('puts the switch back if saving fails', async () => {
    vi.spyOn(api.notifications, 'updatePreferences').mockRejectedValue(new Error('Server unavailable'));
    renderSwitch();
    await waitFor(() => expect(reminderSwitch().disabled).toBe(false));

    fireEvent.click(reminderSwitch());
    expect(await screen.findByText('Server unavailable')).toBeTruthy();
    await waitFor(() => expect(reminderSwitch().checked).toBe(true));
  });
});
