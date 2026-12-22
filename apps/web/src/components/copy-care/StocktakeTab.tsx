import React, { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { StocktakeDto, StocktakeItemDto, StocktakeResult } from '@library/contracts';
import { ArrowLeft, Download } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDateTime } from '../../lib/dates';
import { saveCsv } from '../../lib/saveFile';
import { useDeskIds } from '../circulation/desk/queries';
import { CameraScanButton } from '../scanner/CameraScanner';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Select, TextInput } from '../ui/Input';
import { Pill, PillVariant } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { CareTable, CopyCell } from './CareTable';
import { useCopyCare, useCopyCareAction, useRefreshCopyCare } from './queries';

const RESULTS: Record<StocktakeResult, { label: string; color: PillVariant }> = {
  FOUND: { label: 'Found', color: 'green' },
  MISPLACED: { label: 'On the wrong shelf', color: 'yellow' },
  WRONG_STATUS: { label: "Shouldn't be here", color: 'yellow' },
  UNKNOWN: { label: 'Unknown barcode', color: 'red' },
  MISSING: { label: 'Not found', color: 'red' },
};

function useShelves() {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: ['shelves', orgId, libraryId],
    queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getShelves(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
}

const place = (shelfCode: string | null) => (shelfCode ? `Shelf ${shelfCode}` : 'Whole branch');

export const StocktakeTab: React.FC = () => {
  const [openId, setOpenId] = useState<string | null>(null);
  const [shelfId, setShelfId] = useState('');
  const shelves = useShelves();
  const list = useCopyCare(['stocktakes'], api.copyCare.getStocktakes);
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshCopyCare();
  const start = useMutation({
    mutationFn: () => api.copyCare.startStocktake(orgId!, libraryId!, shelfId || undefined),
    onSuccess: (s) => {
      setOpenId(s.stocktakeId);
      void refresh();
    },
  });

  if (openId) return <Stocktake id={openId} onBack={() => setOpenId(null)} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <Card style={{ padding: '18px' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
          style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
          <div style={{ flex: '1 1 260px' }}>
            <FormField label="What to count" htmlFor="stocktake-shelf" error={(start.error as Error | null)?.message}>
              <Select
                id="stocktake-shelf"
                value={shelfId}
                onChange={(e) => setShelfId(e.target.value)}
                options={[
                  { value: '', label: 'The whole branch' },
                  ...(shelves.data ?? []).map((s) => ({ value: s.locationId, label: `${s.code} · ${s.name}` })),
                ]}
              />
            </FormField>
          </div>
          <Button variant="primary" type="submit" disabled={start.isPending}>
            Start counting
          </Button>
        </form>
      </Card>
      <SectionStatus query={list} loadingMessage="Loading stocktakes...">
        {(items) =>
          items.length === 0 ? (
            <EmptyState title="No stocktakes yet" description="Count one shelf to begin with. You can stop at any time and carry on later." />
          ) : (
            <CareTable headings={['Where', 'Started', 'Scanned', 'Status', '']}>
              {items.map((s) => (
                <tr key={s.stocktakeId}>
                  <td style={{ fontWeight: 600 }}>{place(s.shelfCode)}</td>
                  <td>{formatDateTime(s.startedAt)}</td>
                  <td>{s.scanned}</td>
                  <td>
                    <Pill variant={s.status === 'OPEN' ? 'blue' : s.status === 'COMPLETED' ? 'green' : 'neutral'}>
                      {{ OPEN: 'Counting', COMPLETED: 'Finished', CANCELLED: 'Cancelled' }[s.status]}
                    </Pill>
                  </td>
                  <td>
                    {s.status !== 'CANCELLED' && (
                      <Button size="sm" variant={s.status === 'OPEN' ? 'primary' : 'secondary'} onClick={() => setOpenId(s.stocktakeId)}>
                        {s.status === 'OPEN' ? 'Carry on' : 'See report'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </CareTable>
          )
        }
      </SectionStatus>
    </div>
  );
};

const Stocktake: React.FC<{ id: string; onBack: () => void }> = ({ id, onBack }) => {
  const query = useCopyCare(['stocktakes', id], (o, l) => api.copyCare.getStocktake(o, l, id));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div>
        <Button size="sm" variant="ghost" onClick={onBack} iconLeft={<ArrowLeft size={14} />}>
          All stocktakes
        </Button>
      </div>
      <SectionStatus query={query} loadingMessage="Loading stocktake...">
        {(s) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <h2 style={{ margin: 0, fontSize: '19px' }}>{place(s.shelfCode)}</h2>
              {s.status === 'COMPLETED' && (
                <Button size="sm" variant="secondary" iconLeft={<Download size={14} />} onClick={() => downloadReport(s)}>
                  Download report
                </Button>
              )}
            </div>
            {s.status === 'OPEN' && <ScanPanel stocktake={s} />}
            <dl className="stocktake-counts">
              {(Object.keys(RESULTS) as StocktakeResult[]).map((r) => (
                <div key={r}>
                  <dt>{r === 'MISSING' && s.status === 'OPEN' ? 'Still to find' : RESULTS[r].label}</dt>
                  <dd>{s.counts[r]}</dd>
                </div>
              ))}
            </dl>
            {s.status === 'COMPLETED' && (
              <p style={{ margin: 0, fontSize: '14px' }}>
                Finished {formatDateTime(s.finishedAt)}. {s.markedLost} marked as lost, {s.moved} given the shelf they were found on.
              </p>
            )}
            {s.status === 'OPEN' && <FinishPanel stocktake={s} onClosed={onBack} />}
            <Problems items={s.items} open={s.status === 'OPEN'} />
            {s.truncated && <p className="care-note">Only the first {s.items.length} are listed. The finished report has them all.</p>}
          </div>
        )}
      </SectionStatus>
    </div>
  );
};

const Problems: React.FC<{ items: StocktakeItemDto[]; open: boolean }> = ({ items, open }) =>
  items.length === 0 ? null : (
    <CareTable headings={['Copy', 'Result', 'Belongs on', 'Scanned on']}>
      {items.map((i) => (
        <tr key={`${i.result}-${i.barcode}`}>
          <CopyCell title={i.bookTitle} barcode={i.barcode} />
          <td>
            <Pill variant={open && i.result === 'MISSING' ? 'neutral' : RESULTS[i.result].color}>
              {open && i.result === 'MISSING' ? 'Still to find' : RESULTS[i.result].label}
            </Pill>
            {i.result === 'WRONG_STATUS' && <div className="care-note">Recorded as {i.copyStatus?.toLowerCase()}</div>}
          </td>
          <td>{i.homeShelf ?? '–'}</td>
          <td>{i.scannedShelf ?? '–'}</td>
        </tr>
      ))}
    </CareTable>
  );

interface Scan {
  key: number;
  barcode: string;
  result?: StocktakeResult;
  title?: string | null;
  error?: string;
}

/** Takes scans as fast as a USB scanner sends them, without waiting for each answer. */
const ScanPanel: React.FC<{ stocktake: StocktakeDto }> = ({ stocktake }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshCopyCare();
  const shelves = useShelves();
  const [shelfId, setShelfId] = useState('');
  const [barcode, setBarcode] = useState('');
  const [recent, setRecent] = useState<Scan[]>([]);
  const nextKey = useRef(0);
  const waiting = useRef(0);
  const ready = stocktake.shelfId !== null || shelfId !== '';

  const send = async (text: string) => {
    const code = text.trim();
    if (!code || !ready) return;
    const key = nextKey.current++;
    const show = (scan: Omit<Scan, 'key' | 'barcode'>) =>
      setRecent((prev) => prev.map((s) => (s.key === key ? { ...s, ...scan } : s)));
    setRecent((prev) => [{ key, barcode: code }, ...prev].slice(0, 6));
    waiting.current++;
    try {
      const item = await api.copyCare.scanCopy(orgId!, libraryId!, stocktake.stocktakeId, {
        barcode: code,
        shelfId: shelfId || undefined,
      });
      show({ result: item.result, title: item.bookTitle });
    } catch (err) {
      show({ error: (err as Error).message });
    } finally {
      // Refresh the totals once a burst of scans has settled.
      if (--waiting.current === 0) void refresh();
    }
  };

  return (
    <Card style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {stocktake.shelfId === null && (
        <FormField label="Shelf you are at" htmlFor="scan-shelf">
          <Select
            id="scan-shelf"
            value={shelfId}
            onChange={(e) => setShelfId(e.target.value)}
            options={[
              { value: '', label: 'Choose a shelf' },
              ...(shelves.data ?? []).map((s) => ({ value: s.locationId, label: `${s.code} · ${s.name}` })),
            ]}
          />
        </FormField>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(barcode);
          setBarcode('');
        }}
      >
        <FormField label="Scan each copy on the shelf" hint="Use a USB scanner, the camera, or type a barcode and press Enter" htmlFor="scan-barcode">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <TextInput
              id="scan-barcode"
              value={barcode}
              maxLength={100}
              disabled={!ready}
              autoComplete="off"
              autoFocus
              onChange={(e) => setBarcode(e.target.value)}
            />
            <CameraScanButton kind="copy" keepScanning disabled={!ready} label="Scan copies with the camera" onScanned={(t) => void send(t)} />
            <Button type="submit" variant="secondary" disabled={!ready || !barcode.trim()}>
              Add
            </Button>
          </div>
        </FormField>
      </form>
      <ul aria-label="Latest scans" aria-live="polite" className="care-history" style={{ margin: 0 }}>
        {recent.map((s) => (
          <li key={s.key}>
            <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{s.barcode}</span>{' '}
            {s.error ? (
              <span style={{ color: 'var(--danger-text)' }}>Not saved: {s.error} Scan it again.</span>
            ) : s.result ? (
              <>
                <Pill variant={RESULTS[s.result].color}>{RESULTS[s.result].label}</Pill> {s.title}
              </>
            ) : (
              <span className="care-note">Saving...</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
};

const FinishPanel: React.FC<{ stocktake: StocktakeDto; onClosed: () => void }> = ({ stocktake, onClosed }) => {
  const [markMissingLost, setMarkMissingLost] = useState(false);
  const [moveMisplaced, setMoveMisplaced] = useState(false);
  const { start, isPending } = useCopyCareAction();
  const { counts, stocktakeId } = stocktake;
  return (
    <Card style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px' }}>
      <strong>When you have scanned everything</strong>
      <label className="check-row">
        <input type="checkbox" checked={markMissingLost} onChange={(e) => setMarkMissingLost(e.target.checked)} />
        Mark the {counts.MISSING} not found as lost
      </label>
      <label className="check-row">
        <input type="checkbox" checked={moveMisplaced} onChange={(e) => setMoveMisplaced(e.target.checked)} />
        Make the shelf where they were found the home of the {counts.MISPLACED} on a wrong shelf
      </label>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <Button
          variant="primary"
          disabled={isPending || stocktake.scanned === 0}
          onClick={() =>
            start((o, l) => api.copyCare.completeStocktake(o, l, stocktakeId, { markMissingLost, moveMisplaced }), 'Stocktake finished.')
          }
        >
          Finish stocktake
        </Button>
        <Button
          variant="ghost"
          disabled={isPending}
          onClick={() => {
            if (stocktake.scanned > 0 && !confirm('Cancel this stocktake? Its scans will not be made into a report.')) return;
            start((o, l) => api.copyCare.cancelStocktake(o, l, stocktakeId).then(onClosed), 'Stocktake cancelled.');
          }}
        >
          Cancel stocktake
        </Button>
      </div>
    </Card>
  );
};

function downloadReport(s: StocktakeDto) {
  saveCsv(`stocktake-${s.shelfCode ?? 'branch'}-${s.startedAt.slice(0, 10)}.csv`, [
    ['Result', 'Barcode', 'Title', 'Belongs on', 'Scanned on', 'Recorded status'],
    ...s.items.map((i) => [
      RESULTS[i.result].label, i.barcode, i.bookTitle ?? '', i.homeShelf ?? '', i.scannedShelf ?? '', i.copyStatus ?? '',
    ]),
    ['Found in the right place', s.counts.FOUND],
  ]);
}
