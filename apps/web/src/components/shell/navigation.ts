import type { LucideIcon } from 'lucide-react';
import type { SavedSearchCriteria, StaffPermission } from '@library/contracts';
import {
  ArrowRightLeft,
  BarChart3,
  Baby,
  Barcode,
  CalendarCheck,
  CalendarDays,
  Megaphone,
  MessageSquare,
  Umbrella,
  BookOpen,
  Clock,
  FolderHeart,
  Heart,
  History,
  Home,
  Wrench,
  IdCard,
  MapPin,
  Settings,
  Users,
  Lightbulb,
  Truck,
} from 'lucide-react';

export type LibraryRole = 'OWNER' | 'ADMIN' | 'LIBRARIAN' | 'READER';

/** URL paths. Library pages carry the library id so refresh, back and shared links work. */
export const paths = {
  libraries: '/libraries',
  explore: '/explore',
  organization: '/organization',
  account: '/account',
  privacy: '/privacy',
  /** Where a library's link for a new member leads */
  welcome: '/welcome',
  forgotPassword: '/forgot-password',
  /** Emailed by the API, with a token after a # */
  resetPassword: '/reset-password',
  showcase: '/showcase',
  apiExplorer: '/api-explorer',
  library: (libraryId: string) => `/l/${libraryId}`,
  librarySection: (libraryId: string, section: LibrarySection) => `/l/${libraryId}/${section}`,
  book: (libraryId: string, bookId: string) => `/l/${libraryId}/catalog/${bookId}`,
  /** The catalog already filtered, newest books first. */
  catalogSearch: (libraryId: string, { keywords, author, genre }: Partial<SavedSearchCriteria>) => {
    const q = new URLSearchParams({ sort: 'year' });
    if (keywords) q.set('search', keywords);
    if (author) q.set('author', author);
    if (genre) q.set('genre', genre);
    return `/l/${libraryId}/catalog?${q}`;
  },
  savedSearches: (libraryId: string) => `/l/${libraryId}/catalog?saved=1`,
  community: (libraryId: string, tab: 'challenges' | 'readers' | 'blind-dates') => `/l/${libraryId}/community?tab=${tab}`,
  shelf: (libraryId: string, shelfId: string) => `/l/${libraryId}/shelf/${shelfId}`,
  map: (libraryId: string, rack?: string) => `/l/${libraryId}/map${rack ? `?rack=${encodeURIComponent(rack)}` : ''}`,
};

export type LibrarySection =
  | 'home'
  | 'today'
  | 'notices'
  | 'lost-found'
  | 'feedback'
  | 'want-to-read'
  | 'reading'
  | 'catalog'
  | 'inventory'
  | 'copy-care'
  | 'map'
  | 'circulation'
  | 'my-loans'
  | 'members'
  | 'analytics'
  | 'settings'
  | 'community'
  | 'events'
  | 'family'
  | 'suggestions'
  | 'shelf'
  | 'transfers'
  | 'card';

export interface LibraryNavItem {
  section: LibrarySection;
  label: string;
  icon: LucideIcon;
}

const STAFF: LibraryRole[] = ['OWNER', 'ADMIN', 'LIBRARIAN'];
const ADMINS: LibraryRole[] = ['OWNER', 'ADMIN'];

/** Which roles may open each library section. The API enforces this too; this only shapes the UI. */
export const sectionRoles: Record<LibrarySection, LibraryRole[]> = {
  home: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  'want-to-read': ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  reading: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  catalog: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  map: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  community: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  card: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  // In the reader menu only, but anyone can borrow (loan notifications link here for staff too).
  'my-loans': ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  events: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  // Opened from the label on a shelf; not in any menu.
  shelf: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  family: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  suggestions: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  'lost-found': ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  feedback: ['OWNER', 'ADMIN', 'LIBRARIAN', 'READER'],
  today: STAFF,
  notices: STAFF,
  inventory: STAFF,
  transfers: STAFF,
  'copy-care': STAFF,
  circulation: STAFF,
  members: STAFF,
  analytics: ADMINS,
  settings: ADMINS,
};

/** Sections a reader may also open with one of these permissions from a custom role. */
const sectionPermissions: Partial<Record<LibrarySection, StaffPermission[]>> = {
  today: ['CHECK_IN', 'CHECKOUT'],
  circulation: ['CHECK_IN', 'CHECKOUT', 'FINES', 'MEMBERS'],
  inventory: ['CATALOG'],
  'copy-care': ['CATALOG'],
  transfers: ['CATALOG'],
  members: ['MEMBERS'],
  analytics: ['REPORTS'],
};

export const canOpen = (section: LibrarySection, role: LibraryRole, permissions: StaffPermission[] = []): boolean =>
  sectionRoles[section].includes(role) || !!sectionPermissions[section]?.some((p) => permissions.includes(p));

export function libraryNavFor(role: LibraryRole, permissions: StaffPermission[] = []): LibraryNavItem[] {
  if (role === 'READER') {
    const helping: LibraryNavItem[] = [
      { section: 'today', label: 'Today', icon: CalendarCheck },
      { section: 'circulation', label: 'Circulation Desk', icon: ArrowRightLeft },
      { section: 'inventory', label: 'Copy Inventory', icon: Barcode },
      { section: 'copy-care', label: 'Copy Care', icon: Wrench },
      { section: 'transfers', label: 'Branch Transfers', icon: Truck },
      { section: 'members', label: 'Members', icon: Users },
      { section: 'analytics', label: 'Reports', icon: BarChart3 },
    ];
    return [
      ...helping.filter((i) => canOpen(i.section, role, permissions)),
      { section: 'home', label: 'Home', icon: Home },
      { section: 'catalog', label: 'Catalog & Search', icon: BookOpen },
      { section: 'map', label: 'Floor Map & Shelves', icon: MapPin },
      { section: 'my-loans', label: 'My Loans & Holds', icon: Clock },
      { section: 'want-to-read', label: 'Want to Read', icon: Heart },
      { section: 'reading', label: 'My Reading', icon: History },
      { section: 'suggestions', label: 'Suggest a Book', icon: Lightbulb },
      { section: 'events', label: 'Events', icon: CalendarDays },
      { section: 'community', label: 'Community & Lists', icon: FolderHeart },
      { section: 'family', label: 'Family', icon: Baby },
      { section: 'card', label: 'My Library Card', icon: IdCard },
      { section: 'lost-found', label: 'Lost and Found', icon: Umbrella },
      { section: 'feedback', label: 'Suggestion Box', icon: MessageSquare },
    ];
  }
  const staff: LibraryNavItem[] = [
    { section: 'today', label: 'Today', icon: CalendarCheck },
    { section: 'catalog', label: 'Catalog Management', icon: BookOpen },
    { section: 'inventory', label: 'Copy Inventory', icon: Barcode },
    { section: 'copy-care', label: 'Copy Care', icon: Wrench },
    { section: 'transfers', label: 'Branch Transfers', icon: Truck },
    { section: 'suggestions', label: 'Book Suggestions', icon: Lightbulb },
    { section: 'map', label: 'Floor Plans & Spatial Racks', icon: MapPin },
    { section: 'circulation', label: 'Circulation Desk', icon: ArrowRightLeft },
    { section: 'events', label: 'Events', icon: CalendarDays },
    { section: 'notices', label: 'Notices', icon: Megaphone },
    { section: 'lost-found', label: 'Lost and Found', icon: Umbrella },
    { section: 'feedback', label: 'Suggestion Box', icon: MessageSquare },
  ];
  if (role === 'LIBRARIAN') {
    return [
      ...staff,
      { section: 'members', label: 'Reader Access Requests', icon: Users },
      { section: 'community', label: 'Community & Collections', icon: FolderHeart },
      { section: 'card', label: 'My Library Card', icon: IdCard },
      { section: 'family', label: 'Family', icon: Baby },
      { section: 'home', label: 'My Loans & Reading', icon: History },
    ];
  }
  return [
    ...staff,
    { section: 'members', label: 'Members & Access', icon: Users },
    { section: 'analytics', label: 'Branch Analytics', icon: BarChart3 },
    { section: 'settings', label: 'Branch Settings', icon: Settings },
    { section: 'community', label: 'Community & Collections', icon: FolderHeart },
    { section: 'card', label: 'My Library Card', icon: IdCard },
    { section: 'family', label: 'Family', icon: Baby },
    { section: 'home', label: 'My Loans & Reading', icon: History },
  ];
}

/** Where opening a library lands: readers on their own page, staff on the catalog they manage. */
export const landingSection = (role: LibraryRole): LibrarySection => (role === 'READER' ? 'home' : 'catalog');

const SECTION_TITLES: Record<LibrarySection, string> = {
  home: 'Home',
  today: 'Today at the Desk',
  notices: 'Notices',
  'lost-found': 'Lost and Found',
  feedback: 'Suggestion Box',
  'want-to-read': 'Want to Read',
  reading: 'My Reading',
  catalog: 'Catalog & Search',
  inventory: 'Copy Inventory',
  'copy-care': 'Copy Care',
  map: 'Floor Map & Shelves',
  circulation: 'Circulation Desk',
  'my-loans': 'My Loans & Holds',
  members: 'Members & Access',
  analytics: 'Branch Analytics',
  settings: 'Branch Settings',
  community: 'Community & Lists',
  events: 'Events',
  shelf: 'Shelf',
  family: 'Family',
  suggestions: 'Book Suggestions',
  transfers: 'Branch Transfers',
  card: 'My Library Card',
};

/** Breadcrumb title for the current path. */
export function titleForPath(pathname: string): string {
  const library = /^\/l\/[^/]+\/([^/]+)/.exec(pathname);
  if (library) return SECTION_TITLES[library[1] as LibrarySection] ?? 'Library';
  if (pathname.startsWith(paths.explore)) return 'Explore Directory';
  if (pathname.startsWith(paths.organization)) return 'Organization Hub';
  if (pathname.startsWith(paths.account)) return 'My Account';
  if (pathname.startsWith(paths.showcase)) return 'Component Showcase';
  if (pathname.startsWith(paths.apiExplorer)) return 'API Documentation (Swagger)';
  return 'My Libraries';
}

export const rolePillClass = (role: LibraryRole) =>
  role === 'OWNER' ? 'green' : role === 'ADMIN' ? 'blue' : role === 'LIBRARIAN' ? 'purple' : 'yellow';
