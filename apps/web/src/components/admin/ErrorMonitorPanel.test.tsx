import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ErrorEventDetailDto, ErrorEventSummaryDto } from '@library/contracts';
import { withProviders } from '../../test/queryTestUtils';
import { api } from '../../api/client';
import { preferencesApi } from '../../api/insight';
import { ErrorMonitorPanel } from './ErrorMonitorPanel';

const summary: ErrorEventSummaryDto = {
  errorId: 'e-1',
  source: 'API',
  name: 'TypeError',
  message: 'Cannot read properties of undefined',
  route: 'POST /api/v1/organizations/:orgId/libraries/:libraryId/circulation/checkout',
  libraryId: null,
  release: '1.2.0',
  count: 7,
  firstSeen: '2026-12-18T10:00:00Z',
  lastSeen: '2026-12-19T09:30:00Z',
  resolvedAt: null,
};
const detail: ErrorEventDetailDto = { ...summary, stack: 'TypeError: x\n    at checkout (loans.service.js)', statusCode: 500, resolvedByUserId: null };

describe('ErrorMonitorPanel', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists grouped errors, shows the stack on demand, and marks one resolved', async () => {
    const list = vi.spyOn(api.errors, 'list').mockResolvedValue({ items: [summary], emailConfigured: true });
    vi.spyOn(api.errors, 'get').mockResolvedValue(detail);
    const resolve = vi.spyOn(api.errors, 'resolve').mockResolvedValue({ ...detail, resolvedAt: '2026-12-19T10:00:00Z' });
    render(withProviders(<ErrorMonitorPanel orgId="org-1" />));

    const row = await screen.findByRole('button', { name: /Cannot read properties of undefined/ });
    expect(row.textContent).toContain('×7');
    expect(row.textContent).toContain('Server');
    expect(list).toHaveBeenCalledWith('org-1', 'open');

    fireEvent.click(row);
    expect(await screen.findByText(/at checkout \(loans\.service\.js\)/)).toBeTruthy();
    expect(screen.getByText(/HTTP 500/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Mark resolved/ }));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('org-1', 'e-1'));
  });

  it('lets each person turn the daily email off, where the server can send one', async () => {
    const list = vi.spyOn(api.errors, 'list').mockResolvedValue({ items: [], emailConfigured: true });
    vi.spyOn(preferencesApi, 'get').mockResolvedValue({});
    const save = vi.spyOn(preferencesApi, 'save').mockResolvedValue({ errorSummary: false });
    render(withProviders(<ErrorMonitorPanel orgId="org-1" />));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Email me new errors/ }));
    await waitFor(() => expect(save.mock.calls[0][0]).toEqual({ errorSummary: false }));
    cleanup();

    list.mockResolvedValue({ items: [], emailConfigured: false });
    render(withProviders(<ErrorMonitorPanel orgId="org-1" />));
    expect(((await screen.findByRole('checkbox', { name: /Email me new errors/ })) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Email isn't set up/)).toBeTruthy();
  });

  it('says so when there is nothing open', async () => {
    vi.spyOn(api.errors, 'list').mockResolvedValue({ items: [], emailConfigured: true });
    render(withProviders(<ErrorMonitorPanel orgId="org-1" />));
    expect(await screen.findByText('No open errors')).toBeTruthy();
  });
});
