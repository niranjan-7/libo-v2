import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useShell } from '../components/shell/ShellContext';
import { useLibraryModel } from '../components/shell/useLibraryModel';
import { LibrarySection, landingSection, paths, canOpen } from '../components/shell/navigation';
import { LoadingState } from '../components/ui/StateIndicators';
import { useToast } from '../components/ui/Toast';
import { CatalogScreen } from '../components/catalog/CatalogScreen';
import { lazyScreen } from '../lib/lazyScreens';

// The catalog is where staff land and ships with the app; every other screen loads when first opened.
const BookDetailsScreen = lazyScreen(() => import('../components/catalog/BookDetailsScreen'), 'BookDetailsScreen');
const FloorPlanScreen = lazyScreen(() => import('../components/locations/FloorPlanScreen'), 'FloorPlanScreen');
const InventoryScreen = lazyScreen(() => import('../components/inventory/InventoryScreen'), 'InventoryScreen');
const CopyCareScreen = lazyScreen(() => import('../components/copy-care/CopyCareScreen'), 'CopyCareScreen');
const CirculationDeskScreen = lazyScreen(() => import('../components/circulation/CirculationDeskScreen'), 'CirculationDeskScreen');
const ReaderCirculationScreen = lazyScreen(() => import('../components/circulation/ReaderCirculationScreen'), 'ReaderCirculationScreen');
const CommunityScreen = lazyScreen(() => import('../components/community/CommunityScreen'), 'CommunityScreen');
const MembersScreen = lazyScreen(() => import('../components/admin/MembersScreen'), 'MembersScreen');
const BranchSettingsScreen = lazyScreen(() => import('../components/admin/BranchSettingsScreen'), 'BranchSettingsScreen');
const AnalyticsScreen = lazyScreen(() => import('../components/admin/AnalyticsScreen'), 'AnalyticsScreen');
const NoticeBanner = lazyScreen(() => import('../components/notices/NoticeBanner'), 'NoticeBanner');
const LostFoundScreen = lazyScreen(() => import('../components/lost-found/LostFoundScreen'), 'LostFoundScreen');
const FeedbackScreen = lazyScreen(() => import('../components/feedback/FeedbackScreen'), 'FeedbackScreen');
const ReportsOnlyScreen = lazyScreen(() => import('../components/admin/ReportsOnlyScreen'), 'ReportsOnlyScreen');
const EventsScreen = lazyScreen(() => import('../components/events/EventsScreen'), 'EventsScreen');
const FamilyScreen = lazyScreen(() => import('../components/family/FamilyScreen'), 'FamilyScreen');
const ShelfScreen = lazyScreen(() => import('../components/locations/ShelfScreen'), 'ShelfScreen');
const NoticesScreen = lazyScreen(() => import('../components/notices/NoticesScreen'), 'NoticesScreen');
const TodayScreen = lazyScreen(() => import('../components/desk/TodayScreen'), 'TodayScreen');
const HomeScreen = lazyScreen(() => import('../components/home/HomeScreen'), 'HomeScreen');
const WishlistScreen = lazyScreen(() => import('../components/reading/WishlistScreen'), 'WishlistScreen');
const ReadingScreen = lazyScreen(() => import('../components/reading/ReadingScreen'), 'ReadingScreen');
const SuggestionsScreen = lazyScreen(() => import('../components/suggestions/SuggestionsScreen'), 'SuggestionsScreen');
const TransfersScreen = lazyScreen(() => import('../components/transfers/TransfersScreen'), 'TransfersScreen');
const LibraryCardScreen = lazyScreen(() => import('../components/library-card/LibraryCardScreen'), 'LibraryCardScreen');

/** The `:libraryId` of the current route. Only use under LibraryLayout. */
export function useLibraryId(): string {
  const { libraryId } = useParams();
  if (!libraryId) throw new Error('useLibraryId used outside a library route');
  return libraryId;
}

/**
 * Wraps every /l/:libraryId page. The URL is the source of truth: it selects
 * that library in AuthContext (screens read the selection from there), and
 * sends the user back to their libraries if they can't access it.
 */
export const LibraryLayout: React.FC = () => {
  const libraryId = useLibraryId();
  const { accessibleLibraries } = useLibraryModel();
  const { activeLibrary, selectActiveLibrary } = useAuth();
  const { showToast } = useToast();
  const hasAccess = accessibleLibraries.some((l) => l.libraryId === libraryId);
  const isSelected = activeLibrary?.libraryId === libraryId;

  useEffect(() => {
    if (hasAccess && !isSelected) selectActiveLibrary(libraryId);
  }, [hasAccess, isSelected, libraryId, selectActiveLibrary]);

  // Ref guard: StrictMode runs effects twice in development, which showed the toast twice.
  const warnedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!hasAccess && warnedFor.current !== libraryId) {
      warnedFor.current = libraryId;
      showToast("You don't have access to that library.", 'error');
    }
  }, [hasAccess, libraryId, showToast]);

  if (!hasAccess) return <Navigate to={paths.libraries} replace />;
  if (!isSelected) return <LoadingState message="Opening library..." />;
  // Keyed by library so screens reset their state when switching libraries.
  return (
    <React.Fragment key={libraryId}>
      <Suspense fallback={null}>
        <NoticeBanner />
      </Suspense>
      <Outlet />
    </React.Fragment>
  );
};

/** `/l/:libraryId` itself, and any address in it that doesn't exist. */
export const LibraryLanding: React.FC = () => {
  const libraryId = useLibraryId();
  const { effectiveRole } = useLibraryModel();
  return <Navigate to={paths.librarySection(libraryId, landingSection(effectiveRole))} replace />;
};

/** Sends users without the right role for a section back to the catalog (the API enforces this too). */
export const RequireSection: React.FC<{ section: LibrarySection; children: React.ReactNode }> = ({ section, children }) => {
  const libraryId = useLibraryId();
  const { effectiveRole, permissions } = useLibraryModel();
  if (!canOpen(section, effectiveRole, permissions)) {
    return <Navigate to={paths.librarySection(libraryId, 'catalog')} replace />;
  }
  return <>{children}</>;
};

function useLibraryNav() {
  const libraryId = useLibraryId();
  const navigate = useNavigate();
  return {
    libraryId,
    openBook: (bookId: string) => navigate(paths.book(libraryId, bookId)),
    openRack: (rack: string) => navigate(paths.map(libraryId, rack)),
    openCatalog: () => navigate(paths.librarySection(libraryId, 'catalog')),
  };
}

export const CatalogPage: React.FC = () => {
  const { openBook, openRack } = useLibraryNav();
  return <CatalogScreen onSelectBook={openBook} onLocateRack={openRack} />;
};

export const BookPage: React.FC = () => {
  const { bookId } = useParams();
  const { openRack, openCatalog } = useLibraryNav();
  return <BookDetailsScreen key={bookId} bookId={bookId!} onBack={openCatalog} onLocateOnMap={openRack} />;
};

export const InventoryPage: React.FC = () => {
  const { openBook, openRack } = useLibraryNav();
  return <InventoryScreen onSelectBook={openBook} onLocateRack={openRack} />;
};

export const CopyCarePage: React.FC = () => <CopyCareScreen onSelectBook={useLibraryNav().openBook} />;

export const SuggestionsPage: React.FC = () => <SuggestionsScreen />;
export const TransfersPage: React.FC = () => <TransfersScreen />;

export const MapPage: React.FC = () => {
  const { openBook } = useLibraryNav();
  const [params] = useSearchParams();
  const rack = params.get('rack') || 'A';
  // No remount on rack change: the screen follows initialRackCode itself and keeps pan/zoom.
  return <FloorPlanScreen initialRackCode={rack} onSelectBook={openBook} />;
};

export const MyLoansPage: React.FC = () => {
  const { openCatalog } = useLibraryNav();
  return <ReaderCirculationScreen onBrowseCatalog={openCatalog} />;
};

export const CommunityPage: React.FC = () => {
  const { openBook } = useLibraryNav();
  return <CommunityScreen onSelectBook={openBook} />;
};

const MEMBER_TABS = ['members', 'invitations', 'requests', 'waiting'] as const;

export const MembersPage: React.FC = () => {
  const [params] = useSearchParams();
  const location = useLocation();
  const { openInvite } = useShell();
  const tabParam = params.get('tab');
  const initialTab = (MEMBER_TABS as readonly string[]).includes(tabParam || '')
    ? (tabParam as (typeof MEMBER_TABS)[number])
    : 'requests';
  // A new number per navigation, so following another notification link re-applies tab and highlight.
  const navigationNonce = useMemo(
    () => Array.from(location.key).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0),
    [location.key],
  );
  return (
    <MembersScreen
      initialTab={initialTab}
      navigationNonce={navigationNonce}
      highlightRequestId={params.get('highlight')}
      onOpenInviteModal={openInvite}
    />
  );
};

export const CirculationPage: React.FC = () => <CirculationDeskScreen />;
export const AnalyticsPage: React.FC = () => (useLibraryModel().effectiveRole === 'READER' ? <ReportsOnlyScreen /> : <AnalyticsScreen />);
export const SettingsPage: React.FC = () => <BranchSettingsScreen />;
export const LibraryCardPage: React.FC = () => <LibraryCardScreen />;
export const LostFoundPage: React.FC = () => <LostFoundScreen />;
export const FeedbackPage: React.FC = () => <FeedbackScreen />;
export const EventsPage: React.FC = () => <EventsScreen />;
export const FamilyPage: React.FC = () => <FamilyScreen />;
export const ShelfPage: React.FC = () => <ShelfScreen shelfId={useParams().shelfId!} />;
export const NoticesPage: React.FC = () => <NoticesScreen />;
export const TodayPage: React.FC = () => <TodayScreen />;
export const HomePage: React.FC = () => <HomeScreen />;
export const WantToReadPage: React.FC = () => <WishlistScreen />;
export const ReadingPage: React.FC = () => <ReadingScreen />;
