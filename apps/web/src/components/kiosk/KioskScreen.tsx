import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { KioskCheckoutDto, KioskReaderDto } from '@library/contracts';
import { BookCheck, IdCard, Lock, Printer, ScanBarcode } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { ApiError } from '../../api/network';
import { formatDate, setDisplayTimeZone } from '../../lib/dates';
import { CameraScanButton } from '../scanner/CameraScanner';
import type { ScanKind } from '../scanner/barcodeReader';
import { Button } from '../ui/Button';
import { brandColours } from '../branding/useBranding';
import { PromptDialog } from '../ui/PromptDialog';
import { LoadingState } from '../ui/StateIndicators';
import { setKioskDevice } from './kioskDevice';

/** Seconds without a touch, key or scan before the next reader gets a clean start. */
const IDLE_SECONDS = 60;
const DONE_SECONDS = 20;
const WARN_SECONDS = 15;

const ended = (err: unknown) => err instanceof ApiError && err.status === 401;

/** Self-checkout, and nothing else: card, books, done. */
export const KioskScreen: React.FC = () => {
  const session = useQuery({
    queryKey: ['kiosk'],
    queryFn: ({ signal }) => withSignal(signal, () => api.kiosk.session()),
    retry: (count, err) => !ended(err) && count < 3,
    // Notices within a minute that staff ended it from elsewhere
    refetchInterval: 60_000,
  });
  const [card, setCard] = useState<{ number: string; reader: KioskReaderDto } | null>(null);
  const [loans, setLoans] = useState<KioskCheckoutDto[]>([]);
  const [done, setDone] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const read = useMutation({
    mutationFn: (number: string) => api.kiosk.reader(number),
    onSuccess: (reader, number) => setCard({ number, reader }),
  });
  const borrow = useMutation({
    mutationFn: (barcode: string) => api.kiosk.checkout(card!.number, barcode),
    onSuccess: (loan) => setLoans((prev) => [loan, ...prev]),
  });
  const { reset: resetRead } = read;
  const { reset: resetBorrow } = borrow;
  const startOver = useCallback(() => {
    setCard(null);
    setLoans([]);
    setDone(false);
    setLeaving(false);
    resetRead();
    resetBorrow();
  }, [resetRead, resetBorrow]);

  const active = !!card || done || leaving || read.isError;
  const left = useIdleCountdown(active && !borrow.isPending, done ? DONE_SECONDS : IDLE_SECONDS, startOver);

  if (session.data) setDisplayTimeZone(session.data.timezone);
  useEffect(() => {
    document.title = ['Self-checkout', session.data?.libraryName].filter(Boolean).join(' · ');
  }, [session.data?.libraryName]);

  if ([session, read, borrow].some((q) => ended(q.error))) {
    return (
      <main className="kiosk">
        <div className="kiosk-panel">
          <h1>Kiosk mode has ended</h1>
          <p>A librarian can sign in to turn it on again.</p>
          <Button variant="primary" onClick={() => setKioskDevice(false)}>
            Sign in
          </Button>
        </div>
      </main>
    );
  }
  if (!session.data) return <LoadingState message={session.isError ? "Can't reach the library yet. Trying again..." : 'Starting...'} />;

  return (
    <main className="kiosk" style={brandColours(session.data.branding.accent)}>
      <header>
        <strong>
          {session.data.branding.logo && <img src={session.data.branding.logo} alt="" className="brand-mark" />}
          {session.data.libraryName}
        </strong>
        <button type="button" className="icon-btn" aria-label="Staff: leave kiosk mode" onClick={() => setLeaving(true)}>
          <Lock size={16} />
        </button>
      </header>

      {!card ? (
        <div className="kiosk-panel">
          <IdCard size={44} color="var(--accent-text)" aria-hidden="true" />
          <h1>Borrow your books here</h1>
          <p>Scan your library card to start.</p>
          <ScanBox key="card" kind="card" label="Library card number" busy={read.isPending} paused={leaving} onScan={(text) => read.mutate(text)} />
          {read.isError && <Problem error={read.error} />}
        </div>
      ) : done ? (
        <div className="kiosk-panel">
          <BookCheck size={44} color="var(--accent-text)" aria-hidden="true" />
          <h1>{loans.length === 0 ? 'Nothing borrowed' : `Enjoy your ${loans.length === 1 ? 'book' : 'books'}!`}</h1>
          <LoanList loans={loans} />
          <div className="kiosk-actions">
            {loans.length > 0 && (
              <Button variant="secondary" size="lg" iconLeft={<Printer size={18} />} onClick={() => window.print()}>
                Print receipt
              </Button>
            )}
            <Button variant="primary" size="lg" onClick={startOver}>
              Finish
            </Button>
          </div>
        </div>
      ) : (
        <div className="kiosk-panel">
          <ScanBarcode size={44} color="var(--accent-text)" aria-hidden="true" />
          <h1>Hello{card.reader.firstName && `, ${card.reader.firstName}`}</h1>
          {card.reader.blocked ? (
            <p role="alert">{card.reader.blocked}</p>
          ) : (
            <>
              <p>Scan the barcode on each book, one at a time.</p>
              <ScanBox
                key="book"
                kind="copy"
                label="Book barcode"
                busy={borrow.isPending}
                paused={leaving}
                onScan={(text) => borrow.mutate(text)}
              />
              {borrow.isError && <Problem error={borrow.error} />}
              <LoanList loans={loans} />
              <p className="care-note">
                {card.reader.loansOut + loans.length} of {card.reader.loanLimit} books out
              </p>
            </>
          )}
          <div className="kiosk-actions">
            <Button variant="primary" size="lg" disabled={borrow.isPending} onClick={loans.length > 0 ? () => setDone(true) : startOver}>
              {loans.length > 0 ? "I'm done" : 'Cancel'}
            </Button>
          </div>
        </div>
      )}

      {left !== null && left <= WARN_SECONDS && !done && (
        <div className="kiosk-idle" role="alert">
          <span>Still there? Starting over in {left} seconds.</span>
          <Button variant="secondary">I'm still here</Button>
        </div>
      )}

      {done && loans.length > 0 && (
        <section className="kiosk-receipt" aria-hidden="true">
          {session.data.branding.logo && <img src={session.data.branding.logo} alt="" />}
          <h2>{session.data.libraryName}</h2>
          <p>Borrowed {formatDate(new Date())}</p>
          <LoanList loans={loans} />
        </section>
      )}
      {leaving && (
        <PromptDialog
          title="Leave kiosk mode"
          description="For library staff. This device is then signed out."
          label="PIN"
          inputMode="numeric"
          password
          maxLength={6}
          confirmLabel="Leave"
          onConfirm={async (pin) => {
            await api.kiosk.exit(pin);
            setKioskDevice(false);
          }}
          onClose={() => setLeaving(false)}
        />
      )}
    </main>
  );
};

const Problem: React.FC<{ error: Error }> = ({ error }) => (
  <p role="alert" className="kiosk-problem">
    {error.message}
  </p>
);

const LoanList: React.FC<{ loans: KioskCheckoutDto[] }> = ({ loans }) =>
  loans.length === 0 ? null : (
    <ul className="kiosk-loans" aria-label="Borrowed now">
      {loans.map((loan) => (
        <li key={loan.barcode}>
          <strong>{loan.title}</strong>
          <span>Due {formatDate(loan.dueAt)}</span>
        </li>
      ))}
    </ul>
  );

/** Keeps the focus, because a hand-held scanner types into whatever has it. */
const ScanBox: React.FC<{ kind: ScanKind; label: string; busy: boolean; paused: boolean; onScan: (text: string) => void }> = ({
  kind,
  label,
  busy,
  paused,
  onScan,
}) => {
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!busy && !paused) input.current?.focus();
  }, [busy, paused]);
  const scan = (value: string) => {
    if (busy || !value.trim()) return;
    setText('');
    onScan(value.trim());
  };
  return (
    <form
      className="kiosk-scan"
      onSubmit={(e) => {
        e.preventDefault();
        scan(text);
      }}
    >
      <input
        ref={input}
        className="kiosk-input"
        aria-label={label}
        placeholder={label}
        value={text}
        maxLength={100}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        readOnly={busy}
        onChange={(e) => setText(e.target.value)}
      />
      <CameraScanButton kind={kind} label="Scan with the camera" onScanned={scan} disabled={busy} />
      <Button type="submit" variant="secondary" disabled={busy || !text.trim()}>
        {busy ? 'Checking...' : 'Enter'}
      </Button>
    </form>
  );
};

/** Seconds left before `onIdle`, or null while not counting. Any touch or key starts the count again. */
function useIdleCountdown(counting: boolean, seconds: number, onIdle: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!counting) {
      setLeft(null);
      return;
    }
    let last = Date.now();
    const touched = () => {
      last = Date.now();
      setLeft(seconds);
    };
    touched();
    // By the clock, not by counting ticks: browsers slow timers down in the background.
    const timer = setInterval(() => {
      const remaining = Math.ceil(seconds - (Date.now() - last) / 1000);
      if (remaining <= 0) onIdle();
      else setLeft(remaining);
    }, 1000);
    window.addEventListener('pointerdown', touched);
    window.addEventListener('keydown', touched);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', touched);
      window.removeEventListener('keydown', touched);
    };
  }, [counting, seconds, onIdle]);
  return left;
}
