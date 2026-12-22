import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomRoleDto, StaffPermission } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { canOpen, libraryNavFor } from '../shell/navigation';
import { useCan } from '../shell/useCan';
import { RolesCard } from './RolesCard';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib' },
  currentRole: 'MEMBER',
  activeLibrary: { role: 'READER', permissions: [] as string[] },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('what a custom role shows', () => {
  const extra = (...p: StaffPermission[]) => {
    const plain = libraryNavFor('READER').map((i) => i.section);
    return libraryNavFor('READER', p).map((i) => i.section).filter((s) => !plain.includes(s));
  };

  it('adds only the pages its permissions open', () => {
    expect(extra('CHECK_IN', 'CHECKOUT')).toEqual(['today', 'circulation']);
    expect(extra('CATALOG')).toEqual(['inventory', 'copy-care', 'transfers']);
    expect(extra('MEMBERS')).toEqual(['circulation', 'members']);
    expect(extra('REPORTS')).toEqual(['analytics']);
    expect(canOpen('settings', 'READER', ['CHECK_IN', 'CHECKOUT', 'CATALOG', 'FINES', 'REPORTS', 'MEMBERS'])).toBe(false);
    expect(canOpen('notices', 'READER', ['MEMBERS'])).toBe(false);
  });

  it('answers for the permission asked about, and is never full staff', () => {
    auth.activeLibrary.permissions = ['CHECK_IN'];
    const Ask = () => {
      const can = useCan();
      return <p>{[can('CHECK_IN'), can('CHECKOUT'), can('CHECKOUT', 'CHECK_IN'), can()].join()}</p>;
    };
    render(<Ask />);
    expect(screen.getByText('true,false,true,false')).toBeTruthy();
  });
});

describe('RolesCard', () => {
  const volunteer: CustomRoleDto = { roleId: 'r1', name: 'Volunteer', permissions: ['CHECK_IN'], members: [{ userId: 'u1', name: 'Ada' }] };

  it('saves the chosen permissions', async () => {
    vi.spyOn(api.roles, 'list').mockResolvedValue([volunteer]);
    const update = vi.spyOn(api.roles, 'update').mockResolvedValue({ roleId: 'r1' });
    render(withProviders(<RolesCard />));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Volunteer' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Take returns/ }));
    expect((screen.getByRole('button', { name: 'Save role' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Lend books/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('org', 'lib', 'r1', { name: 'Volunteer', permissions: ['CHECKOUT'] }));
  });

  it('offers only readers who do not have the role yet', async () => {
    vi.spyOn(api.roles, 'list').mockResolvedValue([volunteer]);
    const person = (userId: string, displayName: string, role: string) => ({ userId, displayName, role, email: `${userId}@x.test`, status: 'ACTIVE', joinedAt: '' });
    vi.spyOn(api.organizations, 'getMembers').mockResolvedValue([
      person('u1', 'Ada', 'READER'), person('u2', 'Ben', 'READER'), person('u3', 'Cara', 'LIBRARIAN'),
    ] as never);
    const assign = vi.spyOn(api.roles, 'assign').mockResolvedValue(undefined);
    render(withProviders(<RolesCard />));
    fireEvent.click(await screen.findByRole('button', { name: 'Add a person to Volunteer' }));
    const select = (await screen.findByLabelText('Reader')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'u2']);
    fireEvent.change(select, { target: { value: 'u2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Give this role' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('org', 'lib', 'u2', 'r1'));
  });
});
