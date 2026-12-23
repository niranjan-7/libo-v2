import React, { Suspense, useState } from 'react';
import { lazyScreen } from './lib/lazyScreens';
import { PageSkeleton } from './components/ui/StateIndicators';
import { ErrorBoundary } from './components/ui/ErrorBoundary';

const ComponentShowcase = lazyScreen(() => import('./components/showcase/ComponentShowcase'), 'ComponentShowcase');
const PrivacyScreen = lazyScreen(() => import('./components/account/PrivacyScreen'), 'PrivacyScreen');
const ForgotPasswordScreen = lazyScreen(() => import('./components/account/ForgotPasswordScreen'), 'ForgotPasswordScreen');
const ResetPasswordScreen = lazyScreen(() => import('./components/account/ResetPasswordScreen'), 'ResetPasswordScreen');
const TwoFactorRequiredScreen = lazyScreen(() => import('./components/account/TwoFactorRequiredScreen'), 'TwoFactorRequiredScreen');
const FirstSignInScreen = lazyScreen(() => import('./components/members/FirstSignInScreen'), 'FirstSignInScreen');
const KioskScreen = lazyScreen(() => import('./components/kiosk/KioskScreen'), 'KioskScreen');
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './theme/ThemeContext';
import { ToastProvider } from './components/ui/Toast';
import { OfflineCards } from './components/library-card/OfflineCards';
import { AuthScreen } from './components/AuthScreen';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { paths } from './components/shell/navigation';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import { AppRoutes } from './routes/AppRoutes';
import { ConnectivityBanner } from './components/ConnectivityBanner';
import { ConnectionBanner } from './components/ConnectionBanner';
import { isKioskDevice } from './components/kiosk/kioskDevice';
import { BookOpen, ArrowLeft, CloudOff } from 'lucide-react';
import { Button } from './components/ui/Button';

/** Readable by anyone, signed in or not. */
const PUBLIC_SCREENS: Record<string, React.ComponentType> = {
  [paths.privacy]: PrivacyScreen,
  [paths.forgotPassword]: ForgotPasswordScreen,
  [paths.resetPassword]: ResetPasswordScreen,
};

const MainApp: React.FC = () => {
  const { isAuthenticated, isLoading, connectionError, retryConnection, mustSetUpTwoFactor } = useAuth();
  const { pathname } = useLocation();
  const [showStandaloneShowcase, setShowStandaloneShowcase] = useState(false);

  const PublicScreen = PUBLIC_SCREENS[pathname];
  if (PublicScreen) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <PublicScreen />
      </Suspense>
    );
  }

  if (isLoading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: 'var(--canvas)',
          color: 'var(--text)',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '14px',
              background: 'var(--accent)',
              color: '#fff',
              display: 'inline-grid',
              placeItems: 'center',
              marginBottom: '16px',
            }}
          >
            <BookOpen size={24} />
          </div>
          <div style={{ fontSize: '14px', fontWeight: 700 }}>
            Connecting to Library Platform...
          </div>
          <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '4px' }}>
            Resolving tenant session & control-plane state
          </div>
        </div>
      </div>
    );
  }

  // The session couldn't be checked because the server is unreachable: don't show the sign-in
  // form (the user is probably still signed in); wait for the connection instead.
  if (connectionError && !isAuthenticated) {
    return (
      <>
        <ConnectionBanner />
        <div
          role="alert"
          style={{
            minHeight: '80vh',
            display: 'grid',
            placeItems: 'center',
            background: 'var(--canvas)',
            color: 'var(--text)',
            padding: '24px',
          }}
        >
          <div style={{ textAlign: 'center', maxWidth: '460px' }}>
            <CloudOff size={36} color="var(--muted)" style={{ marginBottom: '12px' }} />
            <div style={{ fontSize: '16px', fontWeight: 700 }}>Can't reach the Library Platform right now</div>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '8px 0 16px' }}>
              {connectionError} You're still signed in; this page will carry on as soon as the server answers.
            </p>
            <Button variant="secondary" size="sm" onClick={() => void retryConnection()}>
              Try again now
            </Button>
            <OfflineCards />
          </div>
        </div>
      </>
    );
  }

  if (pathname === paths.welcome) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <ConnectionBanner />
        <FirstSignInScreen />
      </Suspense>
    );
  }

  // Standalone Design System & Component Showcase Mode
  if (showStandaloneShowcase) {
    return (
      <div>
        <div
          style={{
            background: 'var(--surface)',
            borderBottom: '1px solid var(--border)',
            padding: '10px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            position: 'sticky',
            top: 0,
            zIndex: 30,
            backdropFilter: 'blur(10px)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="pill green">UI Audit Mode</span>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
              Inspecting recreated React components & design tokens
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShowStandaloneShowcase(false)}
            iconLeft={<ArrowLeft size={13} />}
          >
            Return to Application
          </Button>
        </div>
        <Suspense fallback={<PageSkeleton />}>
          <ComponentShowcase />
        </Suspense>
      </div>
    );
  }

  return (
    <>
      {/* The scaffold health panel is a developer tool; users get the slim connection bar instead. */}
      {import.meta.env.DEV && <ConnectivityBanner />}
      <ConnectionBanner />
      {isAuthenticated && mustSetUpTwoFactor ? (
        <Suspense fallback={<PageSkeleton />}>
          <TwoFactorRequiredScreen />
        </Suspense>
      ) : isAuthenticated ? (
        <AppRoutes />
      ) : (
        <AuthScreen onOpenShowcase={() => setShowStandaloneShowcase(true)} />
      )}
    </>
  );
};

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          {/* For what isn't inside the shell, which has one of its own around each page. */}
          <ErrorBoundary>
            {/* A kiosk has no user, and shows nothing but self-checkout whatever the address says. */}
            {isKioskDevice() ? (
              <Suspense fallback={<PageSkeleton />}>
                <ConnectionBanner />
                <KioskScreen />
              </Suspense>
            ) : (
              <AuthProvider>
                <MainApp />
              </AuthProvider>
            )}
          </ErrorBoundary>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
    </QueryClientProvider>
  );
};
