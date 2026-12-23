import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { PageSkeleton } from '../ui/StateIndicators';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { lazyScreen, preloadScreens } from '../../lib/lazyScreens';
import { Outlet, matchPath, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CreateOrgModal } from '../CreateOrgModal';
import { CreateLibraryModal } from '../CreateLibraryModal';
import { InviteMemberModal } from '../InviteMemberModal';
import { AcceptInviteModal } from '../AcceptInviteModal';
import { AppearanceDrawer } from '../theme/AppearanceDrawer';
import { HubSidebar, LibrarySidebar } from './Sidebars';
import { MobileTabBar } from './MobileTabBar';
import { TopBar } from './TopBar';
import { useLibraryModel } from './useLibraryModel';
import { useKeepCardForOffline } from '../library-card/savedCards';
import { NotificationsDrawer, useNotifications } from './NotificationsDrawer';
import { ShellActions, ShellProvider } from './ShellContext';
import { paths, titleForPath } from './navigation';
import { useCan } from './useCan';
import type { DeskAction } from '../circulation/CirculationDeskScreen';
import { usePreferences } from '../preferences/usePreferences';
import { useShortcuts } from '../preferences/useShortcuts';
import { useTheme } from '../../theme/ThemeContext';
import { useAuth } from '../../context/AuthContext';

const ShortcutsDialog = lazyScreen(() => import('../preferences/ShortcutsDialog'), 'ShortcutsDialog');
const ReceiptHost = lazyScreen(() => import('../receipts/ReceiptHost'), 'ReceiptHost');
const WelcomeTour = lazyScreen(() => import('../tour/WelcomeTour'), 'WelcomeTour');
const QuickFind = lazyScreen(() => import('./QuickFind'), 'QuickFind');

/** Signed-in layout: sidebar (library or hub), top bar, page outlet, shared dialogs. */
export const AppShell: React.FC = () => {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const libraryId = matchPath('/l/:libraryId/*', location.pathname)?.params.libraryId ?? null;

  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [showCreateOrg, setShowCreateOrg] = useState(false);
  const [showCreateLibrary, setShowCreateLibrary] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [acceptInvite, setAcceptInvite] = useState<{ open: boolean; token: string }>({ open: false, token: '' });
  const [showAppearance, setShowAppearance] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showQuickFind, setShowQuickFind] = useState(false);
  const notifications = useNotifications();

  // Invite links (/?invite=TOKEN) open the accept dialog, then drop the token from the URL.
  const inviteToken = searchParams.get('invite');
  useEffect(() => {
    if (!inviteToken) return;
    setAcceptInvite({ open: true, token: inviteToken });
    const next = new URLSearchParams(searchParams);
    next.delete('invite');
    setSearchParams(next, { replace: true });
  }, [inviteToken, searchParams, setSearchParams]);

  // The browser tab names the page and, inside a library, the library.
  const { currentOrg, currentLibrary } = useAuth();
  const { effectiveRole } = useLibraryModel();
  const isOpenLibrary = !!libraryId && currentLibrary?.libraryId === libraryId;
  const libraryName = isOpenLibrary ? currentLibrary.name : null;
  const isReader = isOpenLibrary && effectiveRole === 'READER';
  // Owners and admins may have no card here; opening the card page keeps theirs.
  const holdsCard = isReader || (isOpenLibrary && effectiveRole === 'LIBRARIAN');
  useKeepCardForOffline(currentOrg?.organization.organizationId, holdsCard ? libraryId : undefined);
  useEffect(() => {
    document.title = [titleForPath(location.pathname), libraryName ?? 'Library Platform'].join(' · ');
  }, [location.pathname, libraryName]);

  const canQuickFind = isOpenLibrary && effectiveRole !== 'READER';
  useEffect(() => {
    if (!canQuickFind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault(); // the browser's own search shortcut
        setShowQuickFind(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canQuickFind]);

  // The theme chosen on another device
  const { preferences } = usePreferences();
  const { setMode } = useTheme();
  const themeElsewhere = preferences?.theme;
  useEffect(() => {
    if (themeElsewhere) setMode(themeElsewhere);
  }, [themeElsewhere, setMode]);

  const [showShortcuts, setShowShortcuts] = useState(false);
  const navigate = useNavigate();
  const can = useCan();
  const toDesk = (open: DeskAction) => () => navigate(paths.librarySection(libraryId!, 'circulation'), { state: { open, at: Date.now() } });
  useShortcuts({
    help: () => setShowShortcuts(true),
    ...(isOpenLibrary && {
      search: canQuickFind ? () => setShowQuickFind(true) : () => navigate(paths.librarySection(libraryId, 'catalog'), { state: { focusSearch: Date.now() } }),
      ...(can('CHECKOUT') && { checkout: toDesk('checkout') }),
      ...(can('CHECK_IN') && { return: toDesk('return') }),
    }),
  });

  // Close the mobile menu whenever the page changes.
  useEffect(() => setIsMobileOpen(false), [location.pathname]);

  // Once the first page is showing, fetch the other screens' code in the background.
  useEffect(() => preloadScreens(), []);

  const actions: ShellActions = useMemo(
    () => ({
      openCreateOrg: () => setShowCreateOrg(true),
      openCreateLibrary: () => setShowCreateLibrary(true),
      openInvite: () => setShowInvite(true),
      openAcceptInvite: (token = '') => setAcceptInvite({ open: true, token }),
      closeMobileNav: () => setIsMobileOpen(false),
    }),
    [],
  );

  return (
    <ShellProvider value={actions}>
      <div className={`app-container ${isReader ? 'has-tab-bar' : ''}`}>
        {isMobileOpen && <div className="sidebar-backdrop" onClick={() => setIsMobileOpen(false)} aria-hidden="true" />}

        <aside className={`app-sidebar ${isMobileOpen ? 'open' : ''}`}>
          {libraryId ? (
            <LibrarySidebar libraryId={libraryId} onNavigate={actions.closeMobileNav} />
          ) : (
            <HubSidebar isMobileOpen={isMobileOpen} onNavigate={actions.closeMobileNav} />
          )}
        </aside>

        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <TopBar
            libraryId={libraryId}
            unreadCount={notifications.unreadCount}
            onToggleMobileNav={() => setIsMobileOpen((open) => !open)}
            onOpenAppearance={() => setShowAppearance(true)}
            onOpenNotifications={() => setShowNotifications(true)}
            onOpenQuickFind={canQuickFind ? () => setShowQuickFind(true) : undefined}
          />
          <main className="app-content">
            {/* Re-keyed per path so the enter animation plays on every navigation. */}
            <div className="tab-content-enter" key={location.pathname}>
              {/* Each screen's code downloads when first opened; show the page outline meanwhile. */}
              <ErrorBoundary key={location.pathname}>
                <Suspense fallback={<PageSkeleton />}>
                  <Outlet />
                </Suspense>
              </ErrorBoundary>
            </div>
          </main>
        </div>

        {isReader && <MobileTabBar libraryId={libraryId} onMore={() => setIsMobileOpen(true)} />}

        {showQuickFind && canQuickFind && currentOrg && (
          <Suspense fallback={null}>
            <QuickFind
              orgId={currentOrg.organization.organizationId}
              libraryId={libraryId!}
              onClose={() => setShowQuickFind(false)}
            />
          </Suspense>
        )}
        <Suspense fallback={null}>
          {showShortcuts && <ShortcutsDialog isStaff={isOpenLibrary && can('CHECK_IN', 'CHECKOUT')} onClose={() => setShowShortcuts(false)} />}
          {isOpenLibrary && <ReceiptHost />}
          {isOpenLibrary && <WelcomeTour name={isReader ? 'reader' : 'staff'} />}
        </Suspense>
        <CreateOrgModal isOpen={showCreateOrg} onClose={() => setShowCreateOrg(false)} />
        <CreateLibraryModal isOpen={showCreateLibrary} onClose={() => setShowCreateLibrary(false)} />
        <InviteMemberModal isOpen={showInvite} onClose={() => setShowInvite(false)} />
        <AcceptInviteModal
          isOpen={acceptInvite.open}
          onClose={() => setAcceptInvite({ open: false, token: '' })}
          initialToken={acceptInvite.token}
        />
        <AppearanceDrawer isOpen={showAppearance} onClose={() => setShowAppearance(false)} />
        <NotificationsDrawer isOpen={showNotifications} onClose={() => setShowNotifications(false)} model={notifications} />
      </div>
    </ShellProvider>
  );
};
