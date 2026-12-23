import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, Building2, Code2, Database, Globe, Library, Sparkles, UserRound, X } from 'lucide-react';
import { brandColours, useBranding } from '../branding/useBranding';
import { libraryNavFor, paths, rolePillClass } from './navigation';
import { useLibraryModel } from './useLibraryModel';

const navClass = ({ isActive }: { isActive: boolean }) => `side-nav-item ${isActive ? 'active' : ''}`;
const pad = (n: number) => String(n).padStart(2, '0');

/** Sidebar while inside a library: back link, branch banner, role-scoped sections. */
export const LibrarySidebar: React.FC<{ libraryId: string; onNavigate: () => void }> = ({ libraryId, onNavigate }) => {
  const navigate = useNavigate();
  const { effectiveRole, permissions, roleLabel, currentBranchName, currentBranchSlug } = useLibraryModel();
  const branding = useBranding();

  return (
    <div className="sidebar-animated" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <button
        onClick={() => {
          navigate(paths.libraries);
          onNavigate();
        }}
        className="back-to-libraries-btn"
        title="Exit this library and return to library hub"
      >
        <ArrowLeft size={15} className="back-arrow-icon" />
        <span>Back to Libraries</span>
      </button>

      <div className={`active-library-banner ${branding?.accent ? 'branded' : ''}`} style={brandColours(branding?.accent)}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '4px' }}>
          <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Active Branch
          </span>
          <span className={`pill ${rolePillClass(effectiveRole)}`} style={{ fontSize: '10px', padding: '1px 6px', fontWeight: 700 }}>
            {roleLabel}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {branding?.logo && <img src={branding.logo} alt="" className="brand-mark" />}
          <div style={{ fontWeight: 800, fontSize: '14px', color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {branding?.displayName ?? currentBranchName}
          </div>
        </div>
        {currentBranchSlug && (
          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>/{currentBranchSlug}</div>
        )}
      </div>

      <nav aria-label="Library workspace" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <div className="section-label">Library Workspace</div>
        {libraryNavFor(effectiveRole, permissions).map((item, idx) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.section}
              to={paths.librarySection(libraryId, item.section)}
              className={navClass}
              onClick={onNavigate}
            >
              <span className="nav-number">{pad(idx + 1)}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon size={16} /> {item.label}
              </span>
            </NavLink>
          );
        })}
      </nav>

      <div style={{ marginTop: 'auto', paddingTop: '16px' }}>
        <NavLink to={paths.account} className={navClass} onClick={onNavigate}>
          <span className="nav-number" aria-hidden="true">
            <UserRound size={13} />
          </span>
          <span>My Account</span>
        </NavLink>
        <NavLink
          to={paths.apiExplorer}
          onClick={onNavigate}
          className={({ isActive }) => `btn sm ${isActive ? 'primary' : 'secondary'}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '7px',
            fontSize: '11px',
            fontWeight: 700,
            marginBottom: '10px',
            width: '100%',
            borderRadius: '9px',
          }}
        >
          <Code2 size={14} /> API Explorer (Swagger)
        </NavLink>

        <div
          style={{
            background: 'var(--canvas)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '12px',
            fontSize: '11px',
            color: 'var(--muted)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--text)' }}>
            <Database size={13} color="var(--accent-text)" />
            <span>Isolated Tenant DB</span>
          </div>
          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Branch: {currentBranchSlug || currentBranchName}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Sidebar outside any library: hub, directory, organization, developer pages. */
export const HubSidebar: React.FC<{ isMobileOpen: boolean; onNavigate: () => void }> = ({ isMobileOpen, onNavigate }) => {
  const { accessibleLibraries, canManageLibraries } = useLibraryModel();

  return (
    <div className="sidebar-animated" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="brand" style={{ position: 'relative' }}>
        <div className="brand-logo">
          <BookOpen size={20} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="brand-title">Library Platform</span>
          <span className="brand-subtitle">Multi-Tenant v2.0</span>
        </div>
        {isMobileOpen && (
          <button onClick={onNavigate} className="icon-btn" style={{ width: '32px', height: '32px' }} aria-label="Close menu">
            <X size={16} />
          </button>
        )}
      </div>

      <nav aria-label="Portals and hub" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <div className="section-label">Portals & Hub</div>

        <NavLink to={paths.libraries} className={navClass} onClick={onNavigate}>
          <span className="nav-number">01</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
            <Library size={16} /> My Libraries
          </span>
          {accessibleLibraries.length > 0 && (
            <span className="pill green" style={{ fontSize: '10px', padding: '1px 6px' }}>
              {accessibleLibraries.length}
            </span>
          )}
        </NavLink>

        <NavLink to={paths.explore} className={navClass} onClick={onNavigate}>
          <span className="nav-number">02</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Globe size={16} /> Explore Directory
          </span>
        </NavLink>

        {canManageLibraries && (
          <NavLink to={paths.organization} className={navClass} onClick={onNavigate}>
            <span className="nav-number">03</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Building2 size={16} /> Organization Hub
            </span>
          </NavLink>
        )}

        <NavLink to={paths.account} className={navClass} onClick={onNavigate}>
          <span className="nav-number" aria-hidden="true">
            <UserRound size={13} />
          </span>
          <span>My Account</span>
        </NavLink>

        <div className="section-label" style={{ marginTop: '10px' }}>Design System</div>
        <NavLink
          to={paths.showcase}
          onClick={onNavigate}
          className={navClass}
          style={({ isActive }) => ({
            background: isActive ? 'var(--accent)' : 'color-mix(in srgb, var(--accent-soft) 40%, transparent)',
            color: isActive ? '#fff' : 'var(--accent-text)',
            fontWeight: 700,
          })}
        >
          {({ isActive }) => (
            <>
              <span
                className="nav-number"
                style={{ background: isActive ? 'rgba(255,255,255,0.2)' : 'var(--accent-soft)', color: isActive ? '#fff' : 'var(--accent-text)' }}
              >
                UI
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={16} /> Component Showcase
              </span>
            </>
          )}
        </NavLink>

        <div className="section-label" style={{ marginTop: '10px' }}>Developer Tools</div>
        <NavLink to={paths.apiExplorer} className={navClass} onClick={onNavigate}>
          <span className="nav-number">API</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
            <Code2 size={16} /> API Explorer (Swagger)
          </span>
          <span className="pill green" style={{ fontSize: '9px', padding: '1px 5px', fontWeight: 800 }}>
            v2.0
          </span>
        </NavLink>
      </nav>

      <div style={{ marginTop: 'auto', paddingTop: '20px' }}>
        <div
          style={{
            background: 'var(--canvas)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '12px',
            fontSize: '11px',
            color: 'var(--muted)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--text)' }}>
            <Globe size={13} color="var(--accent-text)" />
            <span>Library Portal</span>
          </div>
          <div>
            {accessibleLibraries.length} enrolled {accessibleLibraries.length === 1 ? 'branch' : 'branches'}
          </div>
        </div>
      </div>
    </div>
  );
};
