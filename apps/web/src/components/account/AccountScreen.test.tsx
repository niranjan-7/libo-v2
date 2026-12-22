import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecurityDto } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { AccountScreen } from './AccountScreen';

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { displayName: 'Asha', email: 'asha@x.test' } }) }));

const session = { signedInAt: '2026-12-01T10:00:00Z', lastSeenAt: '2026-12-02T10:00:00Z' };
const security: SecurityDto = {
  twoFactorEnabled: false,
  twoFactorRequired: false,
  recoveryCodesLeft: 0,
  sessions: [
    { ...session, sessionId: 's1', device: 'Chrome on Windows', current: true },
    { ...session, sessionId: 's2', device: 'Safari on iPhone', current: false },
  ],
};

describe('AccountScreen', () => {
  const open = (over: Partial<SecurityDto> = {}) => {
    const load = vi.spyOn(api.auth, 'security').mockResolvedValue({ ...security, ...over });
    render(withProviders(<AccountScreen />));
    return load;
  };
  const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('signs out another device, and never offers that for this one', async () => {
    const load = open();
    const end = vi.spyOn(api.auth, 'endSession').mockResolvedValue();
    await screen.findByText('This device');
    expect(screen.queryByRole('button', { name: 'Sign out Chrome on Windows' })).toBeNull();
    click('Sign out Safari on iPhone');
    await waitFor(() => expect(end).toHaveBeenCalledWith('s2'));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('turns two-step sign-in on, and holds on to the recovery codes until they are saved', async () => {
    open();
    vi.spyOn(api.auth, 'setUpTwoFactor').mockResolvedValue({ secret: 'ABCDEFGH', uri: 'otpauth://totp/x?secret=ABCDEFGH' });
    const enable = vi
      .spyOn(api.auth, 'enableTwoFactor')
      .mockRejectedValueOnce(new Error("That code isn't right."))
      .mockResolvedValueOnce({ recoveryCodes: ['AAAAA-BBBBB'] });
    await screen.findByText('Two-step sign-in');
    click('Set up');
    type('Your password', 'Password123!');
    click('Continue');
    await screen.findByAltText('QR code for your authenticator app');
    expect(screen.getByText('ABCD EFGH')).toBeTruthy();
    type('The 6-digit code the app shows', '111111');
    click('Turn on');
    expect((await screen.findByRole('alert')).textContent).toContain("isn't right");
    type('The 6-digit code the app shows', '222222');
    click('Turn on');
    await screen.findByText('AAAAA-BBBBB');
    expect(enable).toHaveBeenLastCalledWith('222222');
    expect((screen.getByRole('button', { name: 'Done' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I've saved my recovery codes"));
    click('Done');
    await waitFor(() => expect(screen.queryByText('AAAAA-BBBBB')).toBeNull());
  });

  it("doesn't let owners and admins turn it off", async () => {
    open({ twoFactorEnabled: true, twoFactorRequired: true, recoveryCodesLeft: 1 });
    await screen.findByText("Owners and admins can't turn it off.");
    expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull();
    expect(screen.getByText(/1 recovery code is left/)).toBeTruthy();
  });

  it('says what has to be settled before deleting, and asks for nothing yet', async () => {
    open();
    vi.spyOn(api.account, 'deletionCheck').mockResolvedValue({ blockers: ['Branch One: 1 book still to return.'], warnings: [] });
    await screen.findByText('Your data');
    click('Delete account');
    expect(await screen.findByText('Branch One: 1 book still to return.')).toBeTruthy();
    expect(screen.queryByLabelText('Your password')).toBeNull();
  });

  it('asks for the password and a code to delete, and stays open when refused', async () => {
    open({ twoFactorEnabled: true });
    vi.spyOn(api.account, 'deletionCheck').mockResolvedValue({ blockers: [], warnings: ['Branch One: 1 hold will be cancelled.'] });
    const remove = vi.spyOn(api.account, 'delete').mockRejectedValue(new Error("That password isn't right."));
    await screen.findByText('Your data');
    click('Delete account');
    expect(await screen.findByText('Branch One: 1 hold will be cancelled.')).toBeTruthy();
    type('Your password', ' spaced ');
    type(/Code from your authenticator app/, '123456');
    click('Delete my account');
    expect((await screen.findByRole('alert')).textContent).toBe("That password isn't right.");
    expect(remove).toHaveBeenCalledWith(' spaced ', '123456');
  });
});
