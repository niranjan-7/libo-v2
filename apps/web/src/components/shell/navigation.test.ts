import { describe, expect, it } from 'vitest';
import { NotificationDto } from '@library/contracts';
import { landingSection, libraryNavFor, paths, sectionRoles, titleForPath } from './navigation';
import { notificationTarget } from './NotificationsDrawer';

const note = (eventType: string, extra: Partial<NotificationDto> = {}) =>
  ({ notificationId: 'n1', eventType, title: '', body: '', createdAt: '', payload: {}, ...extra }) as NotificationDto;

describe('library navigation', () => {
  it('shows readers only reader sections', () => {
    expect(libraryNavFor('READER').map((i) => i.section)).toEqual([
      'home',
      'catalog',
      'map',
      'my-loans',
      'want-to-read',
      'reading',
      'suggestions',
      'events',
      'community',
      'family',
      'card',
      'lost-found',
      'feedback',
    ]);
  });

  it('gives librarians desk tools but not admin settings', () => {
    const sections = libraryNavFor('LIBRARIAN').map((i) => i.section);
    expect(sections).toEqual(expect.arrayContaining(['inventory', 'circulation', 'members']));
    expect(sections).not.toContain('settings');
    expect(sections).not.toContain('analytics');
  });

  it('only lists sections the role is allowed to open', () => {
    for (const role of ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'] as const) {
      for (const item of libraryNavFor(role)) {
        expect(sectionRoles[item.section]).toContain(role);
      }
    }
  });

  it('lands readers on their home and staff on the catalog', () => {
    expect(landingSection('READER')).toBe('home');
    expect(landingSection('LIBRARIAN')).toBe('catalog');
  });

  it('titles the breadcrumb from the URL', () => {
    expect(titleForPath('/l/abc/circulation')).toBe('Circulation Desk');
    expect(titleForPath('/l/abc/catalog/book-1')).toBe('Catalog & Search');
    expect(titleForPath('/explore')).toBe('Explore Directory');
    expect(titleForPath('/libraries')).toBe('My Libraries');
  });

  it('builds library URLs', () => {
    expect(paths.book('lib', 'b 1')).toBe('/l/lib/catalog/b 1');
    expect(paths.map('lib', 'Rack B')).toBe('/l/lib/map?rack=Rack%20B');
  });
});

describe('notificationTarget', () => {
  it('opens a child’s news under Family, and events and challenges where they are', () => {
    expect(notificationTarget(note('LOAN_OVERDUE_REMINDER', { payload: { childUserId: 'c' } }), 'lib')).toBe('/l/lib/family');
    expect(notificationTarget(note('LOAN_OVERDUE_REMINDER'), 'lib')).toBe('/l/lib/my-loans');
    expect(notificationTarget(note('EVENT_PLACE_FREE'), 'lib')).toBe('/l/lib/events');
    expect(notificationTarget(note('CHALLENGE_COMPLETED'), 'lib')).toBe('/l/lib/community?tab=challenges');
  });

  it('opens an offer to take over an organization on the account page, from any library', () => {
    expect(notificationTarget(note('OWNERSHIP_OFFERED'))).toBe('/account');
    expect(notificationTarget(note('OWNERSHIP_DECLINED'))).toBe('/organization');
  });

  it('opens the access-request queue with the request highlighted', () => {
    expect(
      notificationTarget(note('READER_ACCESS_REQUEST_PENDING', { libraryId: 'lib', payload: { requestId: 'r9' } })),
    ).toBe('/l/lib/members?tab=requests&highlight=r9');
  });

  it('sends loan, hold, fine and wallet events to My Loans', () => {
    for (const type of ['LOAN_OVERDUE_FINE', 'RESERVATION_READY_FOR_PICKUP', 'FINE_INCURRED', 'WALLET_TOPUP_SUCCESS']) {
      expect(notificationTarget(note(type, { libraryId: 'lib' }))).toBe('/l/lib/my-loans');
    }
  });

  it('opens the book that is back on the shelf', () => {
    expect(notificationTarget(note('WISHLIST_BOOK_AVAILABLE', { libraryId: 'lib', payload: { bookId: 'b1' } }))).toBe(
      '/l/lib/catalog/b1',
    );
  });

  it('opens the book, the search or the list a saved-search alert is about', () => {
    const target = (payload: object) => notificationTarget(note('SAVED_SEARCH_MATCH', { libraryId: 'lib', payload }));
    expect(target({ bookId: 'b1' })).toBe('/l/lib/catalog/b1');
    expect(target({ search: { keywords: null, author: 'Le Guin', genre: 'Poetry' } })).toBe(
      '/l/lib/catalog?sort=year&author=Le+Guin&genre=Poetry',
    );
    expect(target({})).toBe('/l/lib/catalog?saved=1');
  });

  it('opens an arrived suggestion as a book, and other suggestion and transfer news on their pages', () => {
    const target = (type: string, payload = {}) => notificationTarget(note(type, { libraryId: 'lib', payload }));
    expect(target('SUGGESTION_RECEIVED', { bookId: 'b1' })).toBe('/l/lib/catalog/b1');
    expect(target('SUGGESTION_APPROVED')).toBe('/l/lib/suggestions');
    expect(target('SUGGESTION_DECLINED')).toBe('/l/lib/suggestions?show=closed');
    expect(target('TRANSFER_REQUESTED')).toBe('/l/lib/transfers');
  });

  it('uses the payload or current library, and has no target without one', () => {
    expect(notificationTarget(note('ACCESS_REQUEST_APPROVED', { payload: { libraryId: 'p' } }))).toBe('/l/p/catalog');
    expect(notificationTarget(note('SOMETHING'), 'current')).toBe('/l/current/catalog');
    expect(notificationTarget(note('SOMETHING'))).toBeNull();
  });
});
