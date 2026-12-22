import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import { testQueryClient } from '../../test/queryTestUtils';
import { ForgotPasswordScreen } from './ForgotPasswordScreen';
import { ResetPasswordScreen } from './ResetPasswordScreen';

const Address = () => {
  const { pathname, hash } = useLocation();
  return <span data-testid="address">{pathname + hash}</span>;
};
const open = (ui: React.ReactElement, entry: string | { pathname: string; state: unknown }) =>
  render(
    <QueryClientProvider client={testQueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        {ui}
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ForgotPasswordScreen', () => {
  it('starts with the address typed at sign-in, and does not say whether it has an account', async () => {
    const ask = vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue({ emailAvailable: true });
    open(<ForgotPasswordScreen />, { pathname: '/forgot-password', state: { email: 'asha@x.test' } });
    fireEvent.click(button('Send the link'));
    expect((await screen.findByRole('status')).textContent).toContain('If asha@x.test has an account');
    expect(ask).toHaveBeenCalledWith('asha@x.test');
  });

  it('sends people to the staff when the server has no email', async () => {
    vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue({ emailAvailable: false });
    open(<ForgotPasswordScreen />, '/forgot-password');
    expect(button('Send the link').disabled).toBe(true);
    type('Email address', 'asha@x.test');
    fireEvent.click(button('Send the link'));
    const answer = (await screen.findByRole('status')).textContent;
    expect(answer).toContain('ask the staff at your library');
    expect(answer).not.toContain('Check your email');
  });
});

describe('ResetPasswordScreen', () => {
  it('takes the token out of the address, and saves only a password typed twice', async () => {
    const reset = vi.spyOn(api.auth, 'resetPassword').mockResolvedValue();
    open(<ResetPasswordScreen />, '/reset-password#secret-token');
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/reset-password'));
    type('New password', 'short');
    type('New password again', 'short');
    expect(button('Save new password').disabled).toBe(true);
    type('New password', 'long-enough');
    type('New password again', 'long-enouhg');
    expect(screen.getByText("The two passwords don't match.")).toBeTruthy();
    expect(button('Save new password').disabled).toBe(true);
    type('New password again', 'long-enough');
    fireEvent.click(button('Save new password'));
    expect((await screen.findByRole('status')).textContent).toContain('all your devices are signed out');
    expect(reset).toHaveBeenCalledWith('secret-token', 'long-enough');
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
  });

  it('offers a new link when this one is used up, or missing', async () => {
    vi.spyOn(api.auth, 'resetPassword').mockRejectedValue(new Error('This link has expired or was already used. Ask for a new one.'));
    open(<ResetPasswordScreen />, '/reset-password#old');
    type('New password', 'long-enough');
    type('New password again', 'long-enough');
    fireEvent.click(button('Save new password'));
    expect((await screen.findByRole('alert')).textContent).toContain('expired or was already used');
    expect(screen.getByRole('link', { name: 'Get a new link' }).getAttribute('href')).toBe('/forgot-password');
    cleanup();
    open(<ResetPasswordScreen />, '/reset-password');
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(screen.getByRole('link', { name: 'ask for a new one' })).toBeTruthy();
  });
});
