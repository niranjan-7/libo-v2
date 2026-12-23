import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReportScheduleDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { ReportSchedules } from './ReportSchedules';

const asha = { userId: 'u1', name: 'Asha', email: 'asha@library.test' };
const schedule: ReportScheduleDto = {
  scheduleId: 'r1', kind: 'fines', frequency: 'MONTHLY', recipients: [asha], active: true,
  nextRunOn: '2027-01-01', lastSentAt: null, lastError: 'connect ECONNREFUSED',
};

describe('ReportSchedules', () => {
  const show = (emailConfigured: boolean, items: ReportScheduleDto[] = []) => {
    vi.spyOn(api.reportSchedules, 'list').mockResolvedValue({ items, staff: [asha], emailConfigured });
    render(withProviders(<ReportSchedules orgId="org-1" libraryId="lib-1" />));
  };
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('schedules a report once someone is chosen', async () => {
    const create = vi.spyOn(api.reportSchedules, 'create').mockResolvedValue(schedule);
    show(true);
    await screen.findByText('No reports are scheduled.');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule a report' }));
    const save = screen.getByRole('button', { name: 'Schedule report' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Asha/));
    fireEvent.change(screen.getByLabelText('Report'), { target: { value: 'members' } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('org-1', 'lib-1', { kind: 'members', frequency: 'WEEKLY', recipientUserIds: ['u1'] }),
    );
  });

  it('says when email is off, and why the last one failed', async () => {
    show(false, [schedule]);
    expect(await screen.findByText("Email isn't set up yet")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Send now: Fines' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Last try failed: connect ECONNREFUSED/)).toBeTruthy();
    expect(screen.getByText(/Next: 1 Jan 2027/)).toBeTruthy();
  });
});
