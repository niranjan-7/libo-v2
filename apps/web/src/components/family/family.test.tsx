import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyChildDto, FamilyDto } from '@library/contracts';
import { challengesApi, familyApi, profilesApi } from '../../api/community';
import { withProviders } from '../../test/queryTestUtils';
import { ChallengesPanel } from '../community/ChallengesPanel';
import { ReadersPanel } from '../community/ReadersPanel';
import { FamilyScreen } from './FamilyScreen';
import { MemberFamilyDialog } from './MemberFamilyDialog';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentRole: 'MEMBER', activeLibrary: { role: 'READER' }, currentOrg: { organization: { organizationId: 'org' } }, currentLibrary: { libraryId: 'lib' },
  }),
}));
const page = (ui: React.ReactElement) => render(withProviders(ui));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const child = (change: Partial<FamilyChildDto> = {}): FamilyChildDto => ({
  userId: 'kid', name: 'Mia', ownSignIn: false, adultOn: '2036-05-01', adult: false, maxLoans: 2, childrenOnly: true,
  card: { cardNumber: 'AAAAA-BBBBB', holderName: 'Mia' } as FamilyChildDto['card'], loans: [], holds: [], fines: [], ...change,
});
const family = (change: Partial<FamilyDto>) =>
  vi.spyOn(familyApi, 'get').mockResolvedValue({ allowed: true, guardianName: null, children: [], wallet: { balance: 100, currencyCode: 'INR' }, ...change });

describe('FamilyScreen', () => {
  it('adds a child only once the parent agrees', async () => {
    family({});
    const add = vi.spyOn(familyApi, 'add').mockResolvedValue({ userId: 'kid' });
    page(<FamilyScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a child' }));
    fireEvent.change(screen.getByLabelText(/Child's name/), { target: { value: 'Mia' } });
    fireEvent.change(screen.getByLabelText(/Date of birth/), { target: { value: '2018-05-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add child' }));
    expect(add).not.toHaveBeenCalled(); // the box isn't ticked
    fireEvent.click(screen.getByRole('checkbox', { name: /parent or legal guardian/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add child' }));
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith('org', 'lib', { name: 'Mia', dateOfBirth: '2018-05-01', consent: true, maxLoans: null, childrenOnly: true }),
    );
  });

  it('renews and pays for a child, after asking about the money', async () => {
    family({
      children: [
        child({
          loans: [{ loanId: 'l1', bookTitle: 'Matilda', dueAt: '2027-01-01T10:00:00Z', isOverdue: false }] as FamilyChildDto['loans'],
          fines: [{ fineId: 'f1', outstandingAmount: 40 }] as FamilyChildDto['fines'],
        }),
      ],
    });
    const renew = vi.spyOn(familyApi, 'renew').mockResolvedValue({ dueAt: '' });
    const pay = vi.spyOn(familyApi, 'payFine').mockResolvedValue({ newWalletBalance: 60 });
    page(<FamilyScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Renew Matilda for Mia' }));
    await waitFor(() => expect(renew).toHaveBeenCalledWith('org', 'lib', 'kid', 'l1'));
    fireEvent.click(screen.getByRole('button', { name: /^Pay .*40.* for Mia/ }));
    expect(pay).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pay' }));
    await waitFor(() => expect(pay).toHaveBeenCalledWith('org', 'lib', 'kid', 'f1'));
  });

  it('shows a child who looks after them, and a grown-up child nothing more', async () => {
    family({ allowed: false, guardianName: 'Ada' });
    page(<FamilyScreen />);
    expect(await screen.findByText('Ada looks after your card')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a child' })).toBeNull();
    cleanup();
    family({ children: [child({ adult: true, card: null })] });
    page(<FamilyScreen />);
    expect(await screen.findByText(/you no longer see this card/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Limits/ })).toBeNull();
  });
});

describe('MemberFamilyDialog', () => {
  it('links a parent, and asks again before taking the link away', async () => {
    const of = vi.spyOn(familyApi, 'ofMember').mockResolvedValue({ managed: false, guardian: null, children: [] });
    const link = vi.spyOn(familyApi, 'linkGuardian').mockResolvedValue(undefined);
    const unlink = vi.spyOn(familyApi, 'unlinkGuardian').mockResolvedValue(undefined);
    page(<MemberFamilyDialog userId="kid" name="Mia" onClose={() => undefined} />);
    fireEvent.change(await screen.findByLabelText(/The parent's card number/), { target: { value: 'AAAAA-BBBBB' } });
    fireEvent.change(screen.getByLabelText(/Mia's date of birth/), { target: { value: '2012-05-01' } });
    fireEvent.click(screen.getByRole('checkbox'));
    of.mockResolvedValue({ managed: false, guardian: { userId: 'ada', name: 'Ada', adultOn: '2030-05-01' }, children: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Link the cards' }));
    await waitFor(() => expect(link).toHaveBeenCalledWith('org', 'lib', 'kid', { guardianCardNumber: 'AAAAA-BBBBB', dateOfBirth: '2012-05-01', consent: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the link' }));
    expect(unlink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove the link' }));
    await waitFor(() => expect(unlink).toHaveBeenCalled());
  });
});

describe('ChallengesPanel', () => {
  it('shows progress for everyone in the family, and the name only when chosen', async () => {
    vi.spyOn(challengesApi, 'list').mockResolvedValue({
      today: '2026-07-01', categories: [], keepHistory: true, mayShowName: true,
      challenges: [{
        challengeId: 'c1', title: 'Summer', description: '', targetBooks: 10, startsOn: '2026-06-01', endsOn: '2026-08-31', categoryId: null, categoryName: null,
        audience: null, leaderboard: true, finishers: 1, showMyName: false, leaders: [],
        progress: [{ userId: 'me', name: 'Ada', books: 3, completedAt: null }, { userId: 'kid', name: 'Mia', books: 12, completedAt: '2026-06-20T10:00:00Z' }],
      }],
    });
    const showName = vi.spyOn(challengesApi, 'showMyName').mockResolvedValue(undefined);
    page(<ChallengesPanel />);
    expect((await screen.findByRole('progressbar', { name: 'You: progress in Summer' })).getAttribute('value')).toBe('3');
    expect(screen.getByText('Mia: 12 of 10 books')).toBeTruthy();
    expect(screen.getByText('Finished 20 Jun 2026')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show my name on the leaderboard of Summer' }));
    await waitFor(() => expect(showName).toHaveBeenCalledWith('org', 'lib', 'c1', true));
  });
});

describe('ReadersPanel', () => {
  it('starts private, and offers the shelf only with a public profile', async () => {
    const mine = { userId: 'me', name: 'Ada', allowed: true, keepHistory: true, followers: 0, following: [], visible: false, showShelf: false, about: '' };
    vi.spyOn(profilesApi, 'mine').mockResolvedValue(mine);
    vi.spyOn(profilesApi, 'feed').mockResolvedValue([]);
    vi.spyOn(profilesApi, 'readers').mockResolvedValue([{ userId: 'ben', name: 'Ben', about: '', following: false }]);
    const save = vi.spyOn(profilesApi, 'saveMine').mockResolvedValue({ ...mine, visible: true });
    const follow = vi.spyOn(profilesApi, 'follow').mockResolvedValue(undefined);
    page(<ReadersPanel />);
    const visible = await screen.findByLabelText('Public profile');
    expect(screen.queryByLabelText("Show the books I've read")).toBeNull();
    fireEvent.click(visible);
    expect((screen.getByLabelText("Show the books I've read") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('org', 'lib', { visible: true, showShelf: false, about: '' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Follow Ben' }));
    await waitFor(() => expect(follow).toHaveBeenCalledWith('org', 'lib', 'ben'));
  });
});
