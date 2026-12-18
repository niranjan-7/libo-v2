import React from 'react';
import { Card } from '../../ui/Card';
import { EmptyState } from '../../ui/StateIndicators';
import { SectionStatus } from '../../ui/SectionStatus';
import { useAuditLogs } from './queries';

const th: React.CSSProperties = { padding: '12px 16px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '12px 16px', fontSize: '12px' };

export const AuditTab: React.FC = () => {
  const query = useAuditLogs();
  return (
    <SectionStatus query={query} loadingMessage="Loading audit logs...">
      {({ items }) =>
        items.length === 0 ? (
          <EmptyState
            title="No audit logs available"
            description="Critical administrative actions such as book checkouts, returns, fine waivers, and background sweeps write immutable audit entries."
          />
        ) : (
          <Card style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--canvas-subtle)', borderBottom: '1px solid var(--border)' }}>
                    <th style={th}>Timestamp</th>
                    <th style={th}>Action</th>
                    <th style={th}>Entity</th>
                    <th style={th}>Actor User ID</th>
                    <th style={th}>Audit Details</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((log) => (
                    <tr key={log.auditId} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ ...td, color: 'var(--muted)' }}>
                        {new Date(log.createdAt).toLocaleDateString()}{' '}
                        {new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            background: 'var(--canvas-subtle)',
                            border: '1px solid var(--border)',
                            fontFamily: 'monospace',
                            fontWeight: 700,
                            fontSize: '11px',
                          }}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td style={td}>
                        <strong>{log.entityType}</strong>: {log.entityId ? `${log.entityId.slice(0, 8)}...` : 'N/A'}
                      </td>
                      <td style={{ ...td, fontFamily: 'monospace', color: 'var(--muted)' }}>
                        {log.actorUserId ? `${log.actorUserId.slice(0, 8)}...` : 'SYSTEM'}
                      </td>
                      <td style={{ ...td, color: 'var(--muted)' }}>{log.newValue ? JSON.stringify(log.newValue) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      }
    </SectionStatus>
  );
};
