import React, { useState } from 'react';
import { FineDto, FineStatus } from '@library/contracts';
import { Plus } from 'lucide-react';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { EmptyState } from '../../ui/StateIndicators';
import { SectionStatus } from '../../ui/SectionStatus';
import { FineFilter, useFines } from './queries';
import { readerLabel } from './readerLabel';
import { formatDate } from '../../../lib/dates';

const th: React.CSSProperties = { padding: '12px 16px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '12px 16px' };

const statusColors = (status: FineStatus) =>
  status === FineStatus.PAID
    ? { background: 'var(--status-success-bg)', color: 'var(--status-success-text)' }
    : status === FineStatus.WAIVED
      ? { background: 'var(--status-info-bg)', color: 'var(--status-info-text)' }
      : { background: 'var(--status-danger-bg)', color: 'var(--status-danger-text)' };

export const FinesTab: React.FC<{
  currency: string;
  onAssess: () => void;
  onWaive: (fine: FineDto) => void;
}> = ({ currency, onAssess, onWaive }) => {
  const [status, setStatus] = useState<FineFilter>('all');
  const query = useFines(status);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          {(['all', 'UNPAID', 'PAID', 'WAIVED'] as const).map((st) => (
            <button
              key={st}
              className={`btn ${status === st ? 'primary' : 'ghost'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
              onClick={() => setStatus(st)}
            >
              {st === 'all' ? 'All Fines' : st}
            </button>
          ))}
        </div>
        <Button size="sm" variant="secondary" onClick={onAssess} iconLeft={<Plus size={14} />}>
          Assess Manual Fine
        </Button>
      </div>

      <SectionStatus query={query} loadingMessage="Loading fines...">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState
              title="No fines found"
              description="Overdue fines are accrued automatically by the daily sweep, or assessed manually for damaged/lost books."
            />
          ) : (
            <Card style={{ padding: '0', overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ background: 'var(--canvas-subtle)', borderBottom: '1px solid var(--border)' }}>
                      <th style={th}>Reader ID</th>
                      <th style={th}>Fine Type / Reason</th>
                      <th style={th}>Amount</th>
                      <th style={th}>Outstanding</th>
                      <th style={th}>Status</th>
                      <th style={th}>Date Assessed</th>
                      <th style={{ ...th, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((f) => (
                      <tr key={f.fineId} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ ...td, fontWeight: 600 }} title={f.readerUserId}>
                          {readerLabel(f)}
                        </td>
                        <td style={td}>
                          <div style={{ fontWeight: 600 }}>{f.fineType.replace(/_/g, ' ')}</div>
                          {f.bookTitle && (
                            <div style={{ color: 'var(--muted)', fontSize: '11px' }}>
                              Book: {f.bookTitle} ({f.barcode || 'N/A'})
                            </div>
                          )}
                        </td>
                        <td style={{ ...td, fontWeight: 600 }}>
                          {currency} {f.amount.toFixed(2)}
                        </td>
                        <td
                          style={{
                            ...td,
                            fontWeight: 700,
                            color: f.outstandingAmount > 0 ? 'var(--status-danger-text)' : 'var(--muted)',
                          }}
                        >
                          {currency} {f.outstandingAmount.toFixed(2)}
                        </td>
                        <td style={td}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '2px 8px',
                              borderRadius: '12px',
                              fontSize: '11px',
                              fontWeight: 700,
                              ...statusColors(f.status),
                            }}
                          >
                            {f.status}
                          </span>
                        </td>
                        <td style={{ ...td, color: 'var(--muted)', fontSize: '12px' }}>
                          {formatDate(f.fineDate || f.createdAt)}
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>
                          {f.status === FineStatus.UNPAID && (
                            <Button size="sm" variant="ghost" onClick={() => onWaive(f)}>
                              Waive Fine
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )
        }
      </SectionStatus>
    </div>
  );
};
