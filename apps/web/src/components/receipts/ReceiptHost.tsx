import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { DeskOptionsDto } from '@library/contracts';
import { deskOptionsApi } from '../../api/insight';
import { formatDateTime } from '../../lib/dates';
import { printOnly } from '../../lib/printOnly';
import { onReceiptOffer, ReceiptLine } from '../../lib/receipts';
import { useAuth } from '../../context/AuthContext';
import { useBranding } from '../branding/useBranding';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { deskOptionsKey } from './useDeskOptions';

interface Open {
  title: string;
  group: string;
  lines: ReceiptLine[];
  at: number;
}
/** After this long, the next book is a new visit. */
const SAME_VISIT_MS = 15 * 60_000;

/** Height a roll is cut at: the head and foot, and room for each line. */
const rollHeight = (lines: number) => 70 + lines * 16;

/** Prints receipts, or asks first, as the library has chosen. */
export const ReceiptHost: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { currentLibrary } = useAuth();
  const branding = useBranding();
  const queryClient = useQueryClient();
  const [receipt, setReceipt] = useState<Open | null>(null);
  const [options, setOptions] = useState<DeskOptionsDto | null>(null);
  const [asking, setAsking] = useState(false);
  const latest = useRef<Open | null>(null);

  const print = useCallback((o: DeskOptionsDto, lines: number) => {
    printOnly('printing-receipt', o.paper === 'A4' ? 'size: A4; margin: 18mm;' : `size: 80mm ${rollHeight(lines)}mm; margin: 4mm;`);
    latest.current = null;
  }, []);

  useEffect(
    () =>
      onReceiptOffer(async ({ title, group, line }) => {
        if (!orgId || !libraryId) return;
        // A desk that can't load this setting still works; there is just no receipt.
        const o = await queryClient
          .fetchQuery({ queryKey: deskOptionsKey(orgId, libraryId), queryFn: () => deskOptionsApi.get(orgId, libraryId), staleTime: 5 * 60_000 })
          .catch(() => null);
        if (!o || o.receipts === 'NEVER') return;
        const before = latest.current;
        const more = before?.group === group && Date.now() - before.at < SAME_VISIT_MS;
        const next: Open = { title, group, lines: more ? [...before.lines, line] : [line], at: Date.now() };
        latest.current = next;
        flushSync(() => {
          setOptions(o);
          setReceipt(next);
          setAsking(o.receipts === 'ASK');
        });
        if (o.receipts === 'AUTO') print(o, next.lines.length);
      }),
    [orgId, libraryId, queryClient, print],
  );

  if (!receipt || !options) return null;
  const { lines } = receipt;
  return (
    <>
      {asking && (
        <Dialog
          isOpen
          onClose={() => setAsking(false)}
          size="sm"
          title="Print a receipt?"
          description={`${receipt.title}: ${lines.map((l) => l.text).join(', ')}`}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>Not now</Button>
              <Button
                variant="primary"
                onClick={() => {
                  setAsking(false);
                  print(options, lines.length);
                }}
              >
                Print
              </Button>
            </>
          }
        >
          <p className="home-empty">{lines.length > 1 ? `All ${lines.length} are on one receipt.` : "Lending more? The next ones are added, and you're asked again."}</p>
        </Dialog>
      )}
      {createPortal(
        <section className={`receipt-print-root ${options.paper === 'A4' ? 'a4' : 'roll'}`} aria-hidden="true" data-testid="receipt">
          {options.showLogo && branding?.logo && <img src={branding.logo} alt="" />}
          <h2>{branding?.displayName ?? currentLibrary?.name}</h2>
          <h3>{receipt.title}</h3>
          <p>{formatDateTime(new Date(receipt.at))}</p>
          <ul>
            {lines.map((l, i) => (
              <li key={i}>
                <strong>{l.text}</strong>
                {l.detail && <span>{l.detail}</span>}
              </li>
            ))}
          </ul>
          {options.footer && <p className="receipt-footer">{options.footer}</p>}
        </section>,
        document.body,
      )}
    </>
  );
};
