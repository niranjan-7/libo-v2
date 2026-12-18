import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReportExports, rangeFor } from './ReportExports';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';

describe('ReportExports', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('turns a period into inclusive dates', () => {
    const today = new Date(2026, 11, 19, 15, 0);
    expect(rangeFor('30', '', '', today)).toEqual({ from: '2026-11-20', to: '2026-12-19' });
    expect(rangeFor('all', '', '', today)).toEqual({});
    expect(rangeFor('custom', '2026-01-01', '', today)).toEqual({ from: '2026-01-01', to: undefined });
  });

  it('sends the period for loans but not for inventory', async () => {
    const download = vi.spyOn(api.reports, 'download').mockResolvedValue('x.csv');
    render(withProviders(<ReportExports orgId="org-1" libraryId="lib-1" />));

    fireEvent.change(screen.getByLabelText('Report period'), { target: { value: 'all' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download Loan history' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('org-1', 'lib-1', 'loans', {}));

    fireEvent.change(screen.getByLabelText('Report period'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download Copy inventory' }));
    await waitFor(() => expect(download).toHaveBeenLastCalledWith('org-1', 'lib-1', 'inventory', {}));
  });

  it('blocks dated downloads when the dates are the wrong way round', () => {
    render(withProviders(<ReportExports orgId="org-1" libraryId="lib-1" />));
    fireEvent.change(screen.getByLabelText('Report period'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-05-01' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-04-01' } });
    expect(screen.getByText('Must be after the start date')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Download Fines' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Download Members' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
