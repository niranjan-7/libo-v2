import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, Code2, Library, LogOut, Menu, Moon, Palette, Search, Shield, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { useThemeMode } from '../preferences/useThemeMode';
import { useBranding } from '../branding/useBranding';
import { paths, rolePillClass, titleForPath } from './navigation';
import { useLibraryModel } from './useLibraryModel';

interface TopBarProps {
  libraryId: string | null;
  unreadCount: number;
  onToggleMobileNav: () => void;
  onOpenAppearance: () => void;
  onOpenNotifications: () => void;
  /** Staff inside a library only */
  onOpenQuickFind?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  libraryId,
  unreadCount,
  onToggleMobileNav,
  onOpenAppearance,
  onOpenNotifications,
  onOpenQuickFind,
}) => {
  const { user, logout } = useAuth();
  const { theme } = useTheme();
  const setThemeMode = useThemeMode();
  const { accessibleLibraries, effectiveRole, roleLabel, currentBranchName } = useLibraryModel();
  const branding = useBranding();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const title = titleForPath(pathname);

  return (
    <header className="app-topbar">
      <button type="button" className="icon-btn mobile-menu-btn" aria-label="Toggle navigation menu" onClick={onToggleMobileNav}>
        <Menu size={18} />
      </button>

      {libraryId ? (
        <nav aria-label="Breadcrumb" className="top-crumbs" style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', flexWrap: 'wrap' }}>
          <button
            onClick={() => navigate(paths.libraries)}
            className="btn secondary"
            style={{ padding: '5px 10px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '5px', borderRadius: '8px' }}
            title="Exit to Libraries Hub"
          >
            <ArrowLeft size={13} className="back-arrow-icon" />
            <span>All Libraries</span>
          </button>

          <span style={{ color: 'var(--muted)', opacity: 0.6 }}>/</span>

          {accessibleLibraries.length > 1 ? (
            <select
              aria-label="Switch library"
              value={libraryId}
              onChange={(e) => {
                navigate(e.target.value === '__EXIT__' ? paths.libraries : paths.library(e.target.value));
              }}
              className="top-select"
              style={{ fontWeight: 700, padding: '5px 10px', fontSize: '12px' }}
            >
              {accessibleLibraries.map((lib) => (
                <option key={lib.libraryId} value={lib.libraryId}>
                  {lib.name}
                </option>
              ))}
              <option value="__EXIT__">← Exit to Libraries Hub</option>
            </select>
          ) : (
            <strong style={{ color: 'var(--text)', fontSize: '13px' }}>{branding?.displayName ?? currentBranchName}</strong>
          )}

          <span className="top-page-sep" style={{ color: 'var(--muted)', opacity: 0.6 }}>/</span>
          <span className="top-page" style={{ color: 'var(--muted)', fontSize: '12px' }} aria-current="page">
            {title}
          </span>
        </nav>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
          <Library size={16} color="var(--accent-text)" />
          <strong style={{ color: 'var(--text)', fontSize: '13px' }}>Library Platform Hub</strong>
          <span style={{ color: 'var(--muted)', opacity: 0.6 }}>/</span>
          <span style={{ color: 'var(--muted)', fontSize: '12px' }}>{title}</span>
        </div>
      )}

      <div className="top-spacer" />

      <span className={`pill top-extra ${rolePillClass(effectiveRole)}`} style={{ fontSize: '11px', fontWeight: 700 }}>
        <Shield size={11} style={{ marginRight: '4px' }} />
        {libraryId ? `${roleLabel} • ${currentBranchName}` : roleLabel}
      </span>

      {onOpenQuickFind && (
        <button
          onClick={onOpenQuickFind}
          className="icon-btn"
          title="Find a member, book or copy (Ctrl+K)"
          aria-label="Find a member, book or copy"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search size={16} />
        </button>
      )}

      <button onClick={onOpenAppearance} className="icon-btn" title="Customize theme & appearance" aria-label="Customize theme & appearance">
        <Palette size={16} />
      </button>

      <button
        onClick={onOpenNotifications}
        className="icon-btn"
        style={{ position: 'relative' }}
        title="View notifications"
        aria-label={unreadCount > 0 ? `${unreadCount > 99 ? '99+' : unreadCount} unread notifications` : 'Notifications'}
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: '-3px',
              right: '-3px',
              background: 'var(--status-danger-text)',
              color: '#fff',
              fontSize: '9px',
              fontWeight: 800,
              borderRadius: '10px',
              padding: '1px 5px',
              minWidth: '15px',
              textAlign: 'center',
              lineHeight: '13px',
              boxShadow: '0 2px 4px rgba(0,0,0,0.25)',
            }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      <NavLink
        to={paths.apiExplorer}
        className={({ isActive }) => `btn sm top-extra ${isActive ? 'primary' : 'secondary'}`}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 750, padding: '6px 11px', borderRadius: '8px' }}
        title="Open API Documentation & Interactive Swagger Explorer"
      >
        <Code2 size={13} /> APIs
      </NavLink>

      <button onClick={() => setThemeMode(theme.darkMode ? 'light' : 'dark')} className="icon-btn" title="Toggle light/dark theme" aria-label="Toggle light/dark theme">
        {theme.darkMode ? <Sun size={15} /> : <Moon size={15} />}
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <NavLink to={paths.account} className="account-link top-extra" title="My account">
          <span className="avatar" aria-hidden="true">{user?.displayName ? user.displayName.charAt(0).toUpperCase() : 'U'}</span>
          <span>
            <strong>{user?.displayName}</strong>
            <small>{user?.email}</small>
          </span>
        </NavLink>
        <button onClick={() => logout()} className="btn" style={{ padding: '6px 10px', fontSize: '11px' }} title="Sign Out" aria-label="Sign out">
          <LogOut size={14} />
        </button>
      </div>
    </header>
  );
};
