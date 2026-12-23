import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, Library, Plus, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useShell } from '../components/shell/ShellContext';
import { useLibraryModel } from '../components/shell/useLibraryModel';
import { paths } from '../components/shell/navigation';
import { OwnershipCard } from '../components/admin/OwnershipCard';
import { ErrorMonitorPanel } from '../components/admin/ErrorMonitorPanel';

/** Organization owners/admins: branches, quota, staff invitations. */
export const OrganizationHubPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentOrg, currentRole } = useAuth();
  const { openInvite, openCreateOrg, openCreateLibrary } = useShell();
  const { canManageLibraries, libraryCount, isLibraryLimitReached } = useLibraryModel();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: '28px', fontWeight: 800, margin: '0 0 8px 0', letterSpacing: '-0.02em' }}>
            Organization Hub
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
            Manage organizations, branch provisioning, and staff access permissions for <strong>{currentOrg?.organization.name}</strong>.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={openInvite}
            className="btn secondary"
            style={{ padding: '8px 14px', fontSize: '12px' }}
          >
            <UserPlus size={14} /> Invite Staff
          </button>
          <button
            onClick={openCreateOrg}
            className="btn secondary"
            style={{ padding: '8px 14px', fontSize: '12px' }}
          >
            <Plus size={14} /> New Org
          </button>
          {canManageLibraries && !isLibraryLimitReached && (
            <button
              onClick={openCreateLibrary}
              className="btn primary"
              style={{ padding: '8px 14px', fontSize: '12px' }}
            >
              <Plus size={14} /> Add Branch ({libraryCount}/3)
            </button>
          )}
        </div>
      </div>

      <div style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius)',
        padding: '24px',
        boxShadow: 'var(--shadow)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Building2 size={24} color="var(--accent-text)" />
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800 }}>{currentOrg?.organization.name}</h2>
              <span className="pill green" style={{ fontSize: '11px' }}>{currentRole}</span>
            </div>
            <p style={{ color: 'var(--muted)', fontSize: '13px', margin: '4px 0 0 0' }}>
              Slug: <code>{currentOrg?.organization.slug}</code> &bull; Multi-Tenant Database Isolated
            </p>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '12px', color: 'var(--muted)', marginBottom: '4px' }}>Branch Quota</div>
            <div style={{ fontWeight: 800, fontSize: '18px', color: isLibraryLimitReached ? 'var(--warn-text)' : 'var(--text)' }}>
              {libraryCount} / 3 Branches Used
            </div>
          </div>
        </div>

        <div className="progress" style={{ marginBottom: '24px' }}>
          <div
            className="progress-bar"
            style={{
              width: `${(libraryCount / 3) * 100}%`,
              background: isLibraryLimitReached ? 'var(--warn-text)' : 'var(--accent)',
            }}
          />
        </div>

        <h4 style={{ margin: '0 0 14px 0', fontSize: '13px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
          Branches in this Organization
        </h4>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {currentOrg?.libraries.map((lib) => (
            <div
              key={lib.libraryId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderRadius: '12px',
                background: 'var(--canvas)',
                border: '1px solid var(--border)',
                gap: '16px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <div style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: 'var(--accent-soft)',
                  color: 'var(--accent-text)',
                  display: 'grid',
                  placeItems: 'center',
                }}>
                  <Library size={18} />
                </div>
                <div>
                  <strong style={{ display: 'block', fontSize: '15px' }}>{lib.name}</strong>
                  <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                    /{lib.slug} &bull; Timezone: {lib.timezone}
                  </span>
                </div>
              </div>

              <button
                onClick={() => navigate(paths.library(lib.libraryId))}
                className="library-enter-btn"
              >
                <span>Enter Library</span>
                <ArrowRight size={14} className="arrow-forward-icon" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {currentOrg && currentRole === 'OWNER' && (
        <OwnershipCard orgId={currentOrg.organization.organizationId} orgName={currentOrg.organization.name} />
      )}
      {currentOrg && (currentRole === 'OWNER' || currentRole === 'ADMIN') && (
        <ErrorMonitorPanel orgId={currentOrg.organization.organizationId} />
      )}
    </div>
  );
};
