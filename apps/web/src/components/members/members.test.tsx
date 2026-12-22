import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import * as files from '../../lib/saveFile';
import { withProviders } from '../../test/queryTestUtils';
import { FirstSignInScreen } from './FirstSignInScreen';
import { ImportMembersDialog } from './ImportMembersDialog';
import { rowIssues, rowsFromCsv } from './memberRows';

const auth = vi.hoisted(() => ({
  currentOrg: { organization: { organizationId: 'org' } },
  currentLibrary: { libraryId: 'lib' },
  isAuthenticated: false,
  login: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('member rows', () => {
  it('reads columns by name in any order, and finds what needs fixing', () => {
    const { rows } = rowsFromCsv('E-mail,Card,Full Name\na@x.test,L-1,Asha\nA@x.test,,Ben\nnope,,Cara\nd@x.test,l1,Dan\ne@x.test,,\n');
    expect(rows.map((r) => r.name)).toEqual(['Asha', 'Ben', 'Cara', 'Dan', '']);
    expect([...rowIssues(rows).values()]).toEqual([
      'This email address is in the list twice.',
      "That isn't an email address.",
      'This card number is in the list twice.',
      'Add a name.',
    ]);
    expect(rowsFromCsv('Name\nAsha').error).toContain('"Email"');
  });
});

describe('ImportMembersDialog', () => {
  it('keeps the rows that failed for fixing, and the links of those that worked', async () => {
    const send = vi.spyOn(api.members, 'import').mockResolvedValue({
      emailing: false,
      results: [
        { row: 1, status: 'added', cardNumber: 'C-1', token: 'tok1' },
        { row: 2, status: 'error', message: 'Card C-9 already belongs to someone else.' },
      ],
    });
    const save = vi.spyOn(files, 'saveCsv').mockImplementation(() => undefined);
    render(withProviders(<ImportMembersDialog onClose={() => undefined} />));
    const file = new File(['Name,Email,Card number\nAsha,a@x.test,\nBen,b@x.test,C-9\n'], 'm.csv', { type: 'text/csv' });
    file.text = async () => 'Name,Email,Card number\nAsha,a@x.test,\nBen,b@x.test,C-9\n';
    fireEvent.change(screen.getByLabelText('CSV file of members'), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 people' }));
    await screen.findByText('Card C-9 already belongs to someone else.');
    expect(send.mock.calls[0][2]).toEqual({ rows: [{ name: 'Asha', email: 'a@x.test' }, { name: 'Ben', email: 'b@x.test', cardNumber: 'C-9' }], sendEmails: false });
    fireEvent.click(screen.getByRole('button', { name: 'Download the links' }));
    expect(save.mock.calls[0][1][1]).toEqual(['Asha', 'a@x.test', 'C-1', `${window.location.origin}/welcome#tok1`]);
    expect((screen.getByRole('button', { name: 'Add 1 person' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Card number, row 1'), { target: { value: '' } });
    expect((screen.getByRole('button', { name: 'Add 1 person' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('FirstSignInScreen', () => {
  it('sets the password from the link and signs in with it', async () => {
    window.location.hash = '#abc';
    vi.spyOn(api.members, 'checkFirstLink').mockResolvedValue({ name: 'Asha', email: 'a@x.test' });
    const set = vi.spyOn(api.members, 'firstSignIn').mockResolvedValue({ email: 'a@x.test' });
    render(withProviders(<FirstSignInScreen />));
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'Password123!' } });
    fireEvent.change(screen.getByLabelText('New password again'), { target: { value: 'Password123' } });
    expect(screen.getByRole('alert').textContent).toContain("aren't the same");
    fireEvent.change(screen.getByLabelText('New password again'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and sign in' }));
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('a@x.test', 'Password123!'));
    expect(set).toHaveBeenCalledWith('abc', 'Password123!');
  });
});
