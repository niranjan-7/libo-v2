import React, { Suspense, useEffect, useRef, useState } from 'react';
import { LibraryCardLookupDto } from '@library/contracts';
import { AlertTriangle, ArrowRightLeft, Coins, History, IdCard, ScanLine, X, Users } from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { StatusBadge } from '../ui/Pill';
import { NoticeBox } from '../ui/Notice';
import { CameraScanButton } from '../scanner/CameraScanner';
import { formatShortDate } from '../../lib/dates';
import { lazyScreen } from '../../lib/lazyScreens';
import type { useCan } from '../shell/useCan';
import { planEndText } from '../plans/planText';

const MemberFamilyDialog = lazyScreen(() => import('../family/MemberFamilyDialog'), 'MemberFamilyDialog');
const MemberPlanDialog = lazyScreen(() => import('../plans/MemberPlanDialog'), 'MemberPlanDialog');
const ReaderTimelineDialog = lazyScreen(() => import('../desk/ReaderTimelineDialog'), 'ReaderTimelineDialog');

const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};
const shortDate = (iso: string) => formatShortDate(iso);

/** Looks up a library card for this library. Shared by the desk panel and the checkout dialog. */
export function useCardLookup(orgId?: string, libraryId?: string) {
  const [result, setResult] = useState<LibraryCardLookupDto | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const lookup = async (cardNumber: string) => {
    if (!orgId || !libraryId || !cardNumber.trim()) return null;
    setLoading(true);
    setError('');
    try {
      const found = await api.libraryCard.lookup(orgId, libraryId, cardNumber);
      setResult(found);
      return found;
    } catch (err: any) {
      setResult(null);
      setError(err.message || 'Card lookup failed');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const clear = () => {
    setResult(null);
    setError('');
  };

  return { result, error, loading, lookup, clear };
}

interface CardScanFormProps {
  onSubmit: (cardNumber: string) => void;
  loading: boolean;
  autoFocus?: boolean;
  label?: string;
  /** Set when rendered inside another <form>: forms can't nest, so Enter and the button are handled here instead. */
  insideForm?: boolean;
  submitLabel?: string;
}

/** Text field + button. USB/Bluetooth barcode scanners "type" the code and press Enter, which looks it up. */
export const CardScanForm: React.FC<CardScanFormProps> = ({
  onSubmit,
  loading,
  autoFocus,
  label = 'Library card number',
  insideForm = false,
  submitLabel = 'Look up',
}) => {
  const [value, setValue] = useState('');
  const submit = () => {
    if (value.trim()) onSubmit(value);
  };
  const fields = (
    <>
      <input
        className="input"
        aria-label={label}
        placeholder="Scan or type a library card (e.g. 7K3QD-X9M2A)"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={
          insideForm
            ? (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault(); // don't submit the surrounding form
                  submit();
                }
              }
            : undefined
        }
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        style={{ flex: 1, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', letterSpacing: '0.04em' }}
      />
      <CameraScanButton
        kind="card"
        label={`${label}: scan with camera`}
        disabled={loading}
        onScanned={(text) => {
          setValue(text);
          onSubmit(text); // a scan is complete, so look it up straight away
        }}
      />
      <Button
        type={insideForm ? 'button' : 'submit'}
        onClick={insideForm ? submit : undefined}
        variant="primary"
        disabled={loading || !value.trim()}
        iconLeft={<ScanLine size={15} />}
      >
        {loading ? 'One moment...' : submitLabel}
      </Button>
    </>
  );
  const rowStyle: React.CSSProperties = { display: 'flex', gap: '8px', alignItems: 'center' };

  if (insideForm) {
    return (
      <div role="search" style={rowStyle}>
        {fields}
      </div>
    );
  }
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      style={rowStyle}
    >
      {fields}
    </form>
  );
};

interface CardLookupPanelProps {
  orgId?: string;
  libraryId?: string;
  /** A card to look up straight away (from quick-find), and what changes when it is asked for again. */
  openCard?: string;
  openKey?: string;
  onCheckoutForReader: (reader: { userId: string; name: string; cardNumber: string }) => void;
  onAssessFineForReader: (userId: string) => void;
  /** What to offer; everything unless told otherwise */
  can?: ReturnType<typeof useCan>;
}

/** Circulation desk: scan a member's card to see who they are and what they have out. */
export const CardLookupPanel: React.FC<CardLookupPanelProps> = ({
  orgId,
  libraryId,
  openCard,
  openKey,
  onCheckoutForReader,
  onAssessFineForReader,
  can = () => true,
}) => {
  const { result, error, loading, lookup, clear } = useCardLookup(orgId, libraryId);
  const [changingPlan, setChangingPlan] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [timelineOf, setTimelineOf] = useState<string | null>(null);
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  useEffect(() => {
    if (openCard) void lookupRef.current(openCard);
  }, [openCard, openKey]);

  return (
    <Card>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Scan a library card</h3>
          <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--muted)' }}>
            Find a member by their card to see their loans, holds, wallet and fines, then check books out to them.
          </p>
        </div>

        <CardScanForm onSubmit={lookup} loading={loading} />

        {error && (
          <NoticeBox variant="warn" role="alert">
            {error}
          </NoticeBox>
        )}

        {result && (
          <section aria-label={`Member ${result.holderName}`} style={{ borderTop: '1px solid var(--border)', paddingTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 800 }}>{result.holderName}</div>
                <div style={{ fontSize: '12px', color: 'var(--muted)' }}>
                  {can('MEMBERS') && `${result.email ?? 'No email on file'} · `}Card <span style={{ fontFamily: 'monospace' }}>{result.cardNumber}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <StatusBadge status={result.role} />
                <StatusBadge status={result.status} />
                <button type="button" className="icon-btn" onClick={clear} aria-label="Clear member">
                  <X size={15} />
                </button>
              </div>
            </div>

            {result.status !== 'ACTIVE' && (
              <NoticeBox variant="danger" role="alert" icon={<AlertTriangle size={14} />} style={{ marginTop: '10px' }}>
                This membership is {result.status.toLowerCase()}. Check with an admin before lending.
              </NoticeBox>
            )}

            {result.plan &&
              (result.plan.ended ? (
                <NoticeBox variant="warn" role="alert" style={{ marginTop: '10px' }}>
                  The {result.plan.name} plan {planEndText(result.plan)}. Renew it before lending.
                </NoticeBox>
              ) : (
                <p className="home-empty" style={{ marginTop: '8px' }}>
                  {result.plan.name} plan, {planEndText(result.plan)}
                </p>
              ))}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px', marginTop: '12px' }}>
              <div className="kpi-card">
                <small>Wallet</small>
                <strong>{money(result.wallet.balance, result.wallet.currencyCode)}</strong>
              </div>
              <div className="kpi-card">
                <small>Outstanding fines</small>
                <strong style={{ color: result.outstandingFines > 0 ? 'var(--danger-text)' : undefined }}>
                  {money(result.outstandingFines, result.wallet.currencyCode)}
                </strong>
              </div>
              <div className="kpi-card">
                <small>On loan</small>
                <strong>{result.activeLoans.length}</strong>
              </div>
              <div className="kpi-card">
                <small>Holds</small>
                <strong>{result.activeReservations.length}</strong>
              </div>
            </div>

            {result.activeLoans.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <div className="section-label">On loan</div>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {result.activeLoans.map((loan) => {
                    const overdue = loan.status === 'OVERDUE' || new Date(loan.dueAt).getTime() < Date.now();
                    return (
                      <li key={loan.loanId} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '13px' }}>
                        <span>
                          <strong>{loan.bookTitle}</strong> <span style={{ color: 'var(--muted)' }}>· {loan.barcode}</span>
                        </span>
                        <span style={{ color: overdue ? 'var(--danger-text)' : 'var(--muted)', fontWeight: overdue ? 700 : 500 }}>
                          {overdue ? 'Overdue since' : 'Due'} {shortDate(loan.dueAt)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {result.activeReservations.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <div className="section-label">Holds</div>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {result.activeReservations.map((r) => (
                    <li key={r.reservationId} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '13px' }}>
                      <strong>{r.bookTitle}</strong>
                      <StatusBadge status={r.status} />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
              {can('CHECKOUT') && (
                <Button
                  variant="primary"
                  iconLeft={<ArrowRightLeft size={15} />}
                  onClick={() => onCheckoutForReader({ userId: result.userId, name: result.holderName, cardNumber: result.cardNumber })}
                >
                  Check out to {result.holderName.split(' ')[0]}
                </Button>
              )}
              {can('FINES') && (
                <Button iconLeft={<Coins size={15} />} onClick={() => onAssessFineForReader(result.userId)}>
                  Assess a fine
                </Button>
              )}
              {can('MEMBERS') && (
                <Button iconLeft={<History size={15} />} onClick={() => setTimelineOf(result.userId)}>
                  Timeline and notes
                </Button>
              )}
              {can('MEMBERS') && (
                <Button iconLeft={<Users size={15} />} onClick={() => setFamilyOpen(true)}>
                  Family
                </Button>
              )}
              {can('MEMBERS') && (
                <Button iconLeft={<IdCard size={15} />} onClick={() => setChangingPlan(true)}>
                  Membership plan
                </Button>
              )}
            </div>
          </section>
        )}
      </div>
      {changingPlan && result && (
        <Suspense fallback={null}>
          <MemberPlanDialog
            userId={result.userId}
            name={result.holderName}
            current={result.plan}
            onClose={() => setChangingPlan(false)}
            onSaved={() => {
              setChangingPlan(false);
              void lookup(result.cardNumber);
            }}
          />
        </Suspense>
      )}
      {familyOpen && result && (
        <Suspense fallback={null}>
          <MemberFamilyDialog userId={result.userId} name={result.holderName} onClose={() => setFamilyOpen(false)} />
        </Suspense>
      )}
      {timelineOf && (
        <Suspense fallback={null}>
          <ReaderTimelineDialog readerId={timelineOf} onClose={() => setTimelineOf(null)} />
        </Suspense>
      )}
    </Card>
  );
};
