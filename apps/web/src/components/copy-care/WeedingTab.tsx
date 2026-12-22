import React, { useState } from 'react';
import { WeedingReason } from '@library/contracts';
import { api } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { CopyBatchDialog } from '../inventory/CopyBatchDialog';
import { Button } from '../ui/Button';
import { FormField, Select } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { CareTable, CopyCell } from './CareTable';
import { CONDITIONS, useCopyCare, useRefreshCopyCare } from './queries';

const YEARS = [1, 2, 3, 5];

/** Copies that could leave the collection. */
export const WeedingTab: React.FC<{ onSelectBook: (bookId: string) => void }> = ({ onSelectBook }) => {
  const [years, setYears] = useState(2);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [changing, setChanging] = useState(false);
  const refresh = useRefreshCopyCare();
  const query = useCopyCare(['weeding', years], (o, l) => api.copyCare.getWeeding(o, l, years));
  const items = query.data ?? [];
  const selected = items.filter((c) => picked.has(c.copyId));
  const all = items.length > 0 && selected.length === items.length;
  const why: Record<WeedingReason, string> = {
    UNUSED: `Not borrowed for ${years} ${years === 1 ? 'year' : 'years'}`,
    DAMAGED: 'Damaged',
    SURPLUS: 'More copies than needed',
  };
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <FormField label="Count a copy as unused after" htmlFor="weeding-years">
          <Select
            id="weeding-years"
            value={String(years)}
            onChange={(e) => setYears(Number(e.target.value))}
            options={YEARS.map((y) => ({ value: String(y), label: y === 1 ? '1 year' : `${y} years` }))}
          />
        </FormField>
        <Button variant="secondary" size="sm" disabled={selected.length === 0} onClick={() => setChanging(true)}>
          Change copies{selected.length > 0 ? ` (${selected.length})` : ''}
        </Button>
      </div>
      <SectionStatus query={query} loadingMessage="Looking through the collection...">
        {(copies) =>
          copies.length === 0 ? (
            <EmptyState title="Nothing to weed" description="No unused, damaged or surplus copies." />
          ) : (
            <CareTable
              headings={[
                <input
                  type="checkbox"
                  aria-label="Select all copies shown"
                  checked={all}
                  onChange={() => setPicked(new Set(all ? [] : items.map((c) => c.copyId)))}
                />,
                'Copy', 'Why', 'Shelf', 'Condition', 'Last borrowed',
              ]}
            >
              {copies.map((c) => (
                <tr key={c.copyId}>
                  <td>
                    <input type="checkbox" aria-label={`Select ${c.barcode}`} checked={picked.has(c.copyId)} onChange={() => toggle(c.copyId)} />
                  </td>
                  <CopyCell title={c.bookTitle} barcode={c.barcode} onOpen={() => onSelectBook(c.bookId)} />
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {c.reasons.map((r) => (
                        <Pill key={r}>{why[r]}</Pill>
                      ))}
                    </div>
                  </td>
                  <td>{c.shelfCode}</td>
                  <td>{CONDITIONS[c.condition]}</td>
                  <td>{c.lastLoanAt ? formatDate(c.lastLoanAt) : `Never (added ${formatDate(c.addedAt)})`}</td>
                </tr>
              ))}
            </CareTable>
          )
        }
      </SectionStatus>
      <CopyBatchDialog
        isOpen={changing}
        copies={selected}
        onClose={() => setChanging(false)}
        onDone={() => {
          setChanging(false);
          setPicked(new Set());
          void refresh();
        }}
      />
    </div>
  );
};
