import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Globe, KeyRound, Library, Plus, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useShell } from '../components/shell/ShellContext';
import { useLibraryModel } from '../components/shell/useLibraryModel';
import { paths } from '../components/shell/navigation';

/** Hub landing page: the libraries this user can enter. */
export const MyLibrariesPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { openCreateLibrary, openAcceptInvite } = useShell();
  const { accessibleLibraries, canManageLibraries, isLibraryLimitReached } = useLibraryModel();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: '28px', fontWeight: 800, margin: '0 0 8px 0', letterSpacing: '-0.02em' }}>
            My Libraries
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
            Welcome back, <strong>{user?.displayName}</strong>. Select a library branch below to enter its workspace, or explore public directories.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={() => navigate(paths.explore)}
            className="btn secondary"
            style={{ padding: '8px 14px', fontSize: '12px' }}
          >
            <Globe size={14} /> Explore Directory
          </button>
          {canManageLibraries && !isLibraryLimitReached && (
            <button
              onClick={openCreateLibrary}
              className="btn primary"
              style={{ padding: '8px 14px', fontSize: '12px' }}
            >
              <Plus size={14} /> Add Library Branch
            </button>
          )}
        </div>
      </div>

      {accessibleLibraries.length === 0 ? (
        <div className="empty-state" style={{ padding: '48px 24px' }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: '16px',
            background: 'var(--accent-soft)',
            color: 'var(--accent-text)',
            display: 'grid',
            placeItems: 'center',
            margin: '0 auto 16px auto',
          }}>
            <Library size={28} />
          </div>
          <h3 style={{ margin: '0 0 8px 0', fontSize: '18px', fontWeight: 700 }}>No Enrolled Libraries Yet</h3>
          <p style={{ color: 'var(--muted)', fontSize: '13px', maxWidth: '420px', margin: '0 auto 20px auto' }}>
            You haven't joined any libraries yet. Browse the public directory to find libraries and request reader access, or join via an invitation token.
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button
              onClick={() => navigate(paths.explore)}
              className="btn primary"
              style={{ padding: '8px 16px', fontSize: '13px' }}
            >
              <Globe size={14} /> Browse Public Directory
            </button>
            <button
              onClick={() => openAcceptInvite()}
              className="btn secondary"
              style={{ padding: '8px 16px', fontSize: '13px' }}
            >
              <KeyRound size={14} /> Join via Invite Token
            </button>
          </div>
        </div>
      ) : (
        <div className="library-hub-grid">
          {accessibleLibraries.map((lib, idx) => {
            const isOwner = lib.role === 'OWNER';
            const isAdmin = lib.role === 'ADMIN';
            const isLibrarian = lib.role === 'LIBRARIAN';

            return (
              <div
                key={lib.libraryId}
                className="library-hub-card"
                style={{ animationDelay: `${idx * 0.05}s` }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                    <div style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '12px',
                      background: isOwner || isAdmin ? 'var(--accent-soft)' : isLibrarian ? 'color-mix(in srgb, #8b5cf6 15%, var(--surface))' : 'var(--canvas)',
                      color: isOwner || isAdmin ? 'var(--accent-text)' : isLibrarian ? '#8b5cf6' : 'var(--text)',
                      display: 'grid',
                      placeItems: 'center',
                      fontWeight: 800,
                      fontSize: '18px',
                    }}>
                      <Library size={20} />
                    </div>
                    <span
                      className={`pill ${
                        isOwner ? 'green' : isAdmin ? 'blue' : isLibrarian ? 'purple' : 'yellow'
                      }`}
                      style={{ fontSize: '11px', fontWeight: 700 }}
                    >
                      <Shield size={11} style={{ marginRight: '4px' }} />
                      {lib.role}
                    </span>
                  </div>

                  <h3 style={{ margin: '0 0 6px 0', fontSize: '17px', fontWeight: 700, color: 'var(--text)' }}>
                    {lib.name}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--muted)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div><strong>Org:</strong> {lib.orgName}</div>
                    <div><strong>Slug:</strong> /{lib.slug}</div>
                    {lib.timezone && <div><strong>Timezone:</strong> {lib.timezone}</div>}
                  </div>
                </div>

                <div style={{ paddingTop: '16px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--success-text)', fontWeight: 650 }}>
                    <span style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      background: 'var(--success-text)',
                      display: 'inline-block',
                      animation: 'pulseGlow 2s infinite',
                    }} />
                    Active Database
                  </div>
                  <button
                    onClick={() => navigate(paths.library(lib.libraryId))}
                    className="library-enter-btn"
                    title={`Enter ${lib.name}`}
                  >
                    <span>Enter Library</span>
                    <ArrowRight size={15} className="arrow-forward-icon" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
