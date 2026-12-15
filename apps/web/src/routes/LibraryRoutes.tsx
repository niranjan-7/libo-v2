import React, { useEffect, useMemo, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useShell } from '../components/shell/ShellContext';
import { useLibraryModel } from '../components/shell/useLibraryModel';
import { LibrarySection, paths, sectionRoles } from '../components/shell/navigation';
import { LoadingState } from '../components/ui/StateIndicators';
import { useToast } from '../components/ui/Toast';
import { CatalogScreen } from '../components/catalog/CatalogScreen';
import { BookDetailsScreen } from '../components/catalog/BookDetailsScreen';
import { FloorPlanScreen } from '../components/locations/FloorPlanScreen';
import { InventoryScreen } from '../components/inventory/InventoryScreen';
import { CirculationDeskScreen } from '../components/circulation/CirculationDeskScreen';
import { ReaderCirculationScreen } from '../components/circulation/ReaderCirculationScreen';
import { CommunityScreen } from '../components/community/CommunityScreen';
import { MembersScreen } from '../components/admin/MembersScreen';
import { BranchSettingsScreen } from '../components/admin/BranchSettingsScreen';
import { AnalyticsScreen } from '../components/admin/AnalyticsScreen';
import { LibraryCardScreen } from '../components/library-card/LibraryCardScreen';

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
      <Outlet />
    </React.Fragment>
  );
};

/** Sends users without the right role for a section back to the catalog (the API enforces this too). */
export const RequireSection: React.FC<{ section: LibrarySection; children: React.ReactNode }> = ({ section, children }) => {
  const libraryId = useLibraryId();
  const { effectiveRole } = useLibraryModel();
  if (!sectionRoles[section].includes(effectiveRole)) {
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

const MEMBER_TABS = ['members', 'invitations', 'requests'] as const;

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

export const CirculationPage = CirculationDeskScreen;
export const AnalyticsPage = AnalyticsScreen;
export const SettingsPage = BranchSettingsScreen;
export const LibraryCardPage = LibraryCardScreen;
