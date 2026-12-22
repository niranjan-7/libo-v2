import React, { useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { api } from '../../api/client';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { FormField, Select, TextInput } from '../ui/Input';
import { useToast } from '../ui/Toast';

type Kind = 'loans' | 'fines' | 'inventory' | 'members' | 'replacements' | 'weeding';
type Period = '30' | '90' | '365' | 'all' | 'custom';

const REPORTS: { kind: Kind; label: string; detail: string; dated: boolean }[] = [
  { kind: 'loans', label: 'Loan history', detail: 'Every checkout with borrower, due and return dates, days late', dated: true },
  { kind: 'fines', label: 'Fines', detail: 'Each fine with its book, amount, what is still owed and status', dated: true },
  { kind: 'inventory', label: 'Copy inventory', detail: 'Every copy with shelf, status, condition and who has it now', dated: false },
  { kind: 'replacements', label: 'Replacements', detail: 'Every replacement request with its reason, cost and outcome', dated: true },
  { kind: 'weeding', label: 'Weeding', detail: 'Copies not borrowed for 2 years, damaged, or more than needed', dated: false },
  { kind: 'members', label: 'Members', detail: 'Card numbers, books out, overdue items, fines owed, wallet balance', dated: false },
];

const isoDate = (d: Date) => {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

/** The date range sent for dated reports; undefined ends mean "no limit". */
export function rangeFor(period: Period, from: string, to: string, today = new Date()): { from?: string; to?: string } {
  if (period === 'all') return {};
  if (period === 'custom') return { from: from || undefined, to: to || undefined };
  const start = new Date(today);
  start.setDate(start.getDate() - Number(period) + 1);
  return { from: isoDate(start), to: isoDate(today) };
}

/** Download buttons for spreadsheet (CSV) reports, which open in Excel, Google Sheets or Numbers. */
export const ReportExports: React.FC<{ orgId: string; libraryId: string }> = ({ orgId, libraryId }) => {
  const { showToast } = useToast();
  const [period, setPeriod] = useState<Period>('90');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<Kind | null>(null);

  const badRange = period === 'custom' && !!from && !!to && from > to;

  const download = async (kind: Kind, dated: boolean) => {
    setBusy(kind);
    try {
      const name = await api.reports.download(orgId, libraryId, kind, dated ? rangeFor(period, from, to) : {});
      showToast(`Downloaded ${name}`, 'success');
    } catch (err) {
      showToast((err as Error).message || "The report couldn't be downloaded", 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileSpreadsheet size={16} /> Export reports
          </h3>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Spreadsheet files (CSV) that open in Excel, Google Sheets or Numbers. Times are in the library's time zone.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <FormField label="Loans, fines and replacements from">
            <Select
              aria-label="Report period"
              value={period}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPeriod(e.target.value as Period)}
              options={[
                { value: '30', label: 'Last 30 days' },
                { value: '90', label: 'Last 90 days' },
                { value: '365', label: 'Last 12 months' },
                { value: 'all', label: 'All time' },
                { value: 'custom', label: 'Choose dates' },
              ]}
            />
          </FormField>
          {period === 'custom' && (
            <>
              <FormField label="From">
                <TextInput type="date" aria-label="From date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </FormField>
              <FormField label="To" error={badRange ? 'Must be after the start date' : undefined}>
                <TextInput type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </FormField>
            </>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
        {REPORTS.map((r) => (
          <div
            key={r.kind}
            style={{ border: '1px solid var(--border)', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}
          >
            <div>
              <strong style={{ fontSize: '14px' }}>{r.label}</strong>
              <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px' }}>{r.detail}</div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              iconLeft={<Download size={14} />}
              isLoading={busy === r.kind}
              disabled={busy !== null || (r.dated && badRange)}
              onClick={() => download(r.kind, r.dated)}
              aria-label={`Download ${r.label}`}
            >
              Download
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
};
