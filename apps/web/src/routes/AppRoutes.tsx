import React, { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { LoadingState } from '../components/ui/StateIndicators';
import { useAuth } from '../context/AuthContext';
import { AppShell } from '../components/shell/AppShell';
import { useShell } from '../components/shell/ShellContext';
import { useLibraryModel } from '../components/shell/useLibraryModel';
import { paths } from '../components/shell/navigation';
import { MyLibrariesPage } from '../pages/MyLibrariesPage';
import { lazyScreen } from '../lib/lazyScreens';
const OrganizationHubPage = lazyScreen(() => import('../pages/OrganizationHubPage'), 'OrganizationHubPage');
const LibraryDirectoryScreen = lazyScreen(() => import('../components/catalog/LibraryDirectoryScreen'), 'LibraryDirectoryScreen');
const AccountScreen = lazyScreen(() => import('../components/account/AccountScreen'), 'AccountScreen');
const ApiExplorerScreen = lazyScreen(() => import('../components/api-docs/ApiExplorerScreen'), 'ApiExplorerScreen');
const ComponentShowcase = lazyScreen(() => import('../components/showcase/ComponentShowcase'), 'ComponentShowcase');
import {
  AnalyticsPage,
  BookPage,
  CatalogPage,
  CirculationPage,
  CommunityPage,
  CopyCarePage,
  HomePage,
  InventoryPage,
  LibraryCardPage,
  LibraryLanding,
  LibraryLayout,
  MapPage,
  MembersPage,
  MyLoansPage,
  ReadingPage,
  RequireSection,
  SettingsPage,
  SuggestionsPage,
  TodayPage,
  NoticesPage,
  EventsPage,
  ShelfPage,
  FamilyPage,
  LostFoundPage,
  FeedbackPage,
  TransfersPage,
  WantToReadPage,
} from './LibraryRoutes';

// Older builds remembered "inside a library" here; the URL does that now.
localStorage.removeItem('is_inside_library');

/**
 * `/` picks a landing page, and keeps old share links working:
 * `/?bookId=…`, `/?collectionId=…` and `/?reviewId=…` (generated before library ids were in the URL).
 */
const Landing: React.FC = () => {
  const { search } = useLocation();
  const { activeLibrary } = useAuth();
  const { accessibleLibraries } = useLibraryModel();
  const params = new URLSearchParams(search);

  if (accessibleLibraries.length === 0) return <Navigate to={paths.explore} replace />;
  const library =
    accessibleLibraries.find((l) => l.libraryId === activeLibrary?.libraryId) ?? accessibleLibraries[0];

  const reviewId = params.get('reviewId');
  if (reviewId) return <LegacyReviewRedirect reviewId={reviewId} libraryId={library.libraryId} />;
  const bookId = params.get('bookId');
  if (bookId) return <Navigate to={paths.book(library.libraryId, bookId)} replace />;
  const collectionId = params.get('collectionId');
  if (collectionId) {
    return (
      <Navigate
        to={`${paths.librarySection(library.libraryId, 'community')}?collectionId=${encodeURIComponent(collectionId)}`}
        replace
      />
    );
  }
  if (params.get('invite')) return null; // AppShell opens the invite dialog
  return <Navigate to={paths.library(library.libraryId)} replace />;
};

/** Old review links named only the review; find its book, then open it there. */
const LegacyReviewRedirect: React.FC<{ reviewId: string; libraryId: string }> = ({ reviewId, libraryId }) => {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    api.community
      .getDeepLinkReview(orgId, reviewId)
      .then(({ review }) => {
        if (!cancelled) setTarget(`${paths.book(libraryId, review.bookId)}?reviewId=${encodeURIComponent(reviewId)}`);
      })
      .catch(() => !cancelled && setTarget(paths.library(libraryId)));
    return () => {
      cancelled = true;
    };
  }, [orgId, reviewId, libraryId]);
  return target ? <Navigate to={target} replace /> : <LoadingState message="Opening shared review..." />;
};

const ExplorePage: React.FC = () => {
  const navigate = useNavigate();
  const { openCreateOrg, openAcceptInvite } = useShell();
  return (
    <LibraryDirectoryScreen
      onSelectLibrary={(libraryId) => navigate(paths.library(libraryId))}
      onCreateOrg={openCreateOrg}
      onJoinInvite={() => openAcceptInvite()}
    />
  );
};

const RequireOrgAdmin: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { canManageLibraries } = useLibraryModel();
  return canManageLibraries ? <>{children}</> : <Navigate to={paths.libraries} replace />;
};

export const AppRoutes: React.FC = () => (
  <Routes>
    <Route element={<AppShell />}>
      <Route index element={<Landing />} />
      <Route path="libraries" element={<MyLibrariesPage />} />
      <Route path="explore" element={<ExplorePage />} />
      <Route
        path="organization"
        element={
          <RequireOrgAdmin>
            <OrganizationHubPage />
          </RequireOrgAdmin>
        }
      />
      <Route path="account" element={<AccountScreen />} />
      <Route path="showcase" element={<ComponentShowcase />} />
      <Route path="api-explorer" element={<ApiExplorerScreen />} />

      <Route path="l/:libraryId" element={<LibraryLayout />}>
        <Route index element={<LibraryLanding />} />
        <Route path="home" element={<HomePage />} />
        <Route path="want-to-read" element={<WantToReadPage />} />
        <Route path="reading" element={<ReadingPage />} />
        <Route path="catalog" element={<CatalogPage />} />
        <Route path="catalog/:bookId" element={<BookPage />} />
        <Route path="map" element={<MapPage />} />
        <Route path="community" element={<CommunityPage />} />
        <Route path="my-loans" element={<MyLoansPage />} />
        <Route path="card" element={<LibraryCardPage />} />
        <Route path="suggestions" element={<SuggestionsPage />} />
        <Route path="today" element={<RequireSection section="today"><TodayPage /></RequireSection>} />
        <Route path="shelf/:shelfId" element={<RequireSection section="shelf"><ShelfPage /></RequireSection>} />
        <Route path="events" element={<RequireSection section="events"><EventsPage /></RequireSection>} />
        <Route path="family" element={<RequireSection section="family"><FamilyPage /></RequireSection>} />
        <Route path="lost-found" element={<RequireSection section="lost-found"><LostFoundPage /></RequireSection>} />
        <Route path="feedback" element={<RequireSection section="feedback"><FeedbackPage /></RequireSection>} />
        <Route path="notices" element={<RequireSection section="notices"><NoticesPage /></RequireSection>} />
        <Route path="transfers" element={<RequireSection section="transfers"><TransfersPage /></RequireSection>} />
        <Route path="inventory" element={<RequireSection section="inventory"><InventoryPage /></RequireSection>} />
        <Route path="copy-care" element={<RequireSection section="copy-care"><CopyCarePage /></RequireSection>} />
        <Route path="circulation" element={<RequireSection section="circulation"><CirculationPage /></RequireSection>} />
        <Route path="members" element={<RequireSection section="members"><MembersPage /></RequireSection>} />
        <Route path="analytics" element={<RequireSection section="analytics"><AnalyticsPage /></RequireSection>} />
        <Route path="settings" element={<RequireSection section="settings"><SettingsPage /></RequireSection>} />
        <Route path="*" element={<LibraryLanding />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  </Routes>
);
