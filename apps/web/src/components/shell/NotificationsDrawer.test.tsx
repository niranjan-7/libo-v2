import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../../test/queryTestUtils';
import { ToastProvider } from '../ui/Toast';
import { NotificationsDrawer } from './NotificationsDrawer';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentLibrary: { libraryId: 'lib-1' } }),
}));

const model = { notifications: [], unreadCount: 0, markAsRead: vi.fn(), markAllAsRead: vi.fn() };

const renderDrawer = (isOpen: boolean, onClose: () => void) =>
  render(
    <QueryClientProvider client={testQueryClient()}>
      <MemoryRouter>
        <ToastProvider>
          <NotificationsDrawer isOpen={isOpen} onClose={onClose} model={model} />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('NotificationsDrawer', () => {
  afterEach(cleanup);

  it('closes on Escape', () => {
    const onClose = vi.fn();
    renderDrawer(true, onClose);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape while closed', () => {
    const onClose = vi.fn();
    renderDrawer(false, onClose);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
