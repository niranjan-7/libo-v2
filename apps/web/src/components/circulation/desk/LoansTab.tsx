import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { LoanDto, LoanStatus } from '@library/contracts';
import { User } from 'lucide-react';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { TextInput } from '../../ui/Input';
import { StatusBadge } from '../../ui/Pill';
import { EmptyState } from '../../ui/StateIndicators';
import { SectionStatus } from '../../ui/SectionStatus';
import { useCan } from '../../shell/useCan';
import { useToast } from '../../ui/Toast';
import { api } from '../../../api/client';
import { LoanFilter, useCirculationPolicy, useDeskIds, useLoans, useRefreshDesk } from './queries';
import { readerLabel } from './readerLabel';
import { formatDate } from '../../../lib/dates';
import { Dialog } from '../../ui/Dialog';

const th: React.CSSProperties = { padding: '12px 16px', fontWeight: 600 };
const td: React.CSSProperties = { padding: '12px 16px' };

export const LoansTab: React.FC<{ onReturn: (barcode: string) => void; initialFilter?: LoanFilter }> = ({
  onReturn,
  initialFilter = 'ACTIVE',
}) => {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const [status, setStatus] = useState<LoanFilter>(initialFilter);
  const query = useLoans(debouncedSearch, status);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 260px' }}>
          <TextInput
            placeholder="Search by title, author, reader ID or barcode..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {(['all', 'ACTIVE', 'DUE_TODAY', 'OVERDUE', 'RETURNED'] as const).map((st) => (
            <button
              key={st}
              className={`btn ${status === st ? 'primary' : 'ghost'}`}
              style={{ fontSize: '12px', padding: '6px 12px' }}
              onClick={() => setStatus(st)}
            >
              {st === 'all' ? 'All Loans' : st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      <SectionStatus query={query} loadingMessage="Loading loans...">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState
              title="No loans matching filter"
              description="Check out a copy using the walk-in checkout button above."
            />
          ) : (
            <LoansTable loans={items} onReturn={onReturn} />
          )
        }
      </SectionStatus>
    </div>
  );
};

const LoansTable: React.FC<{ loans: LoanDto[]; onReturn: (barcode: string) => void }> = ({ loans, onReturn }) => {
  const { orgId, libraryId } = useDeskIds();
  const can = useCan();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const maxRenewals = useCirculationPolicy().data?.maxExtensions;
  const renew = useMutation({
    mutationFn: (loan: LoanDto) => api.circulation.extendLoan(orgId!, libraryId!, loan.loanId),
    onSuccess: (loan) => {
      showToast(`Renewed. Now due ${formatDate(loan.dueAt)}`, 'success');
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Could not renew this loan', 'error'),
  });
  // The desk may renew against the readers' rules, but is told which one it's setting aside.
  const askToRenew = (loan: LoanDto) => {
    const reason = loan.renewal && !loan.renewal.allowed ? loan.renewal.reason : null;
    if (!reason || confirm(`The reader is told: "${reason}"\n\nRenew it for them anyway?`)) renew.mutate(loan);
  };

  const [losing, setLosing] = useState<LoanDto | null>(null);

  return (
  <Card style={{ padding: '0', overflow: 'hidden' }}>
    {losing && <LostLoanDialog loan={losing} onClose={() => setLosing(null)} />}
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
        <thead>
          <tr style={{ background: 'var(--canvas-subtle)', borderBottom: '1px solid var(--border)' }}>
            <th style={th}>Book Title / Barcode</th>
            <th style={th}>Borrower</th>
            <th style={th}>Due Date</th>
            <th style={th}>Status</th>
            <th style={th}>Renewals</th>
            <th style={{ ...th, textAlign: 'right' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((loan) => {
            const dueDate = new Date(loan.dueAt);
            const isOverdue = loan.isOverdue || dueDate.getTime() < Date.now();
            // Still out: the daily sweep marks late loans OVERDUE, and those still need a Return button.
            const isActive = loan.status === LoanStatus.ACTIVE || loan.status === LoanStatus.OVERDUE;
            return (
              <tr key={loan.loanId} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={td}>
                  <div style={{ fontWeight: 700 }}>{loan.bookTitle}</div>
                  <div style={{ color: 'var(--muted)', fontSize: '12px', fontFamily: 'monospace' }}>{loan.barcode}</div>
                </td>
                <td style={td}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <User size={14} color="var(--muted)" />
                    <span style={{ fontWeight: 600 }} title={loan.readerUserId ?? undefined}>
                      {readerLabel(loan)}
                    </span>
                  </div>
                </td>
                <td style={td}>
                  <div
                    style={{
                      fontWeight: isOverdue && isActive ? 700 : 500,
                      color: isOverdue && isActive ? 'var(--status-danger-text)' : undefined,
                    }}
                  >
                    {formatDate(dueDate)}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                    Checked out {formatDate(loan.checkedOutAt)}
                  </div>
                </td>
                <td style={td}>
                  <StatusBadge
                    status={loan.status === LoanStatus.RETURNED ? 'Returned' : loan.status === LoanStatus.LOST ? 'Lost' : isOverdue ? 'Overdue' : 'Active'}
                  />
                </td>
                <td style={{ ...td, color: 'var(--muted)' }}>{loan.extensionCount}
                  {maxRenewals !== undefined && ` / ${maxRenewals}`}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>
                  {isActive && (
                    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                      {can('CHECKOUT') && (
                        <Button size="sm" variant="ghost" disabled={renew.isPending} onClick={() => askToRenew(loan)}>
                          Renew
                        </Button>
                      )}
                      {can() && (
                        <Button size="sm" variant="ghost" onClick={() => setLosing(loan)}>
                          Lost
                        </Button>
                      )}
                      {can('CHECK_IN') && (
                        <Button size="sm" variant="secondary" onClick={() => onReturn(loan.barcode)}>
                          Return
                        </Button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </Card>
  );
};

const LostLoanDialog: React.FC<{ loan: LoanDto; onClose: () => void }> = ({ loan, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [replace, setReplace] = useState(true);
  const markLost = useMutation({
    mutationFn: () => api.circulation.markLoanLost(orgId!, libraryId!, loan.loanId, replace),
    onSuccess: () => {
      showToast(`"${loan.bookTitle}" marked as lost${replace ? ' and a replacement requested' : ''}.`, 'success');
      onClose();
      void refresh();
    },
  });
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={`Mark "${loan.bookTitle}" as lost?`}
      description="This ends the loan and its late fines, and tells the reader. It can't be undone here. If the book turns up, return it as usual."
    >
      <label className="check-row">
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        Ask for this copy to be replaced
      </label>
      {markLost.isError && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px', marginTop: '10px' }}>
          {(markLost.error as Error).message}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
        <Button variant="secondary" onClick={onClose}>
          Go back
        </Button>
        <Button variant="primary" disabled={markLost.isPending} onClick={() => markLost.mutate()}>
          {markLost.isPending ? 'Saving...' : 'Mark as lost'}
        </Button>
      </div>
    </Dialog>
  );
};
