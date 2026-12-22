import React, { useEffect, useState } from 'react';
import { BATCH_LIMIT, FineDto, FineStatus, OrgRole } from '@library/contracts';
import { Plus } from 'lucide-react';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { EmptyState } from '../../ui/StateIndicators';
import { SectionStatus } from '../../ui/SectionStatus';
import { FineFilter, useFines } from './queries';
import { readerLabel } from './readerLabel';
import { formatDate } from '../../../lib/dates';
import { useAuth } from '../../../context/AuthContext';

const th: React.CSSProperties = { padding: '12px 16px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '12px 16px' };

const statusColors = (status: FineStatus) =>
  status === FineStatus.PAID
    ? { background: 'var(--status-success-bg)', color: 'var(--status-success-text)' }
    : status === FineStatus.WAIVED
      ? { background: 'var(--status-info-bg)', color: 'var(--status-info-text)' }
      : { background: 'var(--status-danger-bg)', color: 'var(--status-danger-text)' };

const canWaive = (f: FineDto) => f.status === FineStatus.UNPAID || f.status === FineStatus.PARTIALLY_PAID;

export const FinesTab: React.FC<{
  currency: string;
  onAssess: () => void;
  onWaive: (fines: FineDto[]) => void;
}> = ({ currency, onAssess, onWaive }) => {
  const [status, setStatus] = useState<FineFilter>('all');
  const query = useFines(status);
  const { currentRole } = useAuth();
  const mayWaive = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;

  // Only what is on screen can be waived, so a pick never outlives its row.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setPicked(new Set()), [status]);
  const waivable = (query.data?.items ?? []).filter(canWaive);
  const selected = waivable.filter((f) => picked.has(f.fineId));
  const allSelected = waivable.length > 0 && selected.length === waivable.length;
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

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
        <div style={{ display: 'flex', gap: '8px' }}>
          {selected.length > 0 && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onWaive(selected)}
              disabled={selected.length > BATCH_LIMIT}
            >
              Waive {selected.length} selected
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onAssess} iconLeft={<Plus size={14} />}>
            Assess Manual Fine
          </Button>
        </div>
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
                      {mayWaive && (
                        <th style={{ ...th, width: '1%', paddingRight: 0 }}>
                          <input
                            type="checkbox"
                            aria-label="Select all unpaid fines shown"
                            checked={allSelected}
                            disabled={waivable.length === 0}
                            onChange={() => setPicked(new Set(allSelected ? [] : waivable.map((f) => f.fineId)))}
                          />
                        </th>
                      )}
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
                        {mayWaive && (
                          <td style={{ ...td, paddingRight: 0 }}>
                            {canWaive(f) && (
                              <input
                                type="checkbox"
                                aria-label={`Select fine of ${currency} ${f.outstandingAmount.toFixed(2)} for ${readerLabel(f)}`}
                                checked={picked.has(f.fineId)}
                                onChange={() => toggle(f.fineId)}
                              />
                            )}
                          </td>
                        )}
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
                            <Button size="sm" variant="ghost" onClick={() => onWaive([f])}>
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
