import React, { Suspense, useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLocation, useSearchParams } from 'react-router-dom';
import { FineDto, ReservationDto } from '@library/contracts';
import {
  AlertTriangle,
  ArrowRightLeft,
  Barcode,
  BellRing,
  BookOpen,
  CheckCircle2,
  Clock,
  MonitorSmartphone,
  Play,
  Plus,
  Receipt,
  Settings,
} from 'lucide-react';
import { api } from '../../api/client';
import { Button } from '../ui/Button';
import { Card, KpiCard } from '../ui/Card';
import { Tabs } from '../ui/Tabs';
import { useCan } from '../shell/useCan';
import { useToast } from '../ui/Toast';
import { CardLookupPanel } from './CardLookupPanel';
import { useCirculationPolicy, useCirculationStats, useDeskIds, useFines, useRefreshDesk, useWaiverRequests } from './desk/queries';
import { LoansTab } from './desk/LoansTab';
import { ReservationsTab } from './desk/ReservationsTab';
import { FinesTab } from './desk/FinesTab';
import { AuditTab } from './desk/AuditTab';
import { WaiverRequestsTab } from './desk/WaiverRequestsTab';
import { CheckoutDialog, CheckoutPrefill } from './desk/CheckoutDialog';
import { ReturnDialog } from './desk/ReturnDialog';
import { AssessFineDialog, WaiveFineDialog } from './desk/FineDialogs';
import { PolicyDialog } from './desk/PolicyDialog';
import { lazyScreen } from '../../lib/lazyScreens';
import { readerLabel } from './desk/readerLabel';
import type { DeskLinkState } from '../shell/QuickFind';

const KioskDialog = lazyScreen(() => import('../kiosk/KioskDialog'), 'KioskDialog');

/** What a keyboard shortcut opens the desk with */
export type DeskAction = 'checkout' | 'return';

type DeskTab = 'loans' | 'reservations' | 'fines' | 'waivers' | 'audit';

/**
 * The circulation desk. Each stat tile and each tab loads (and can fail) on its own,
 * and only the open tab fetches its list.
 */
export const CirculationDeskScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const refresh = useRefreshDesk();

  // What the daily summary's counts open
  const [show] = useState(useSearchParams()[0].get('show'));
  const can = useCan();
  const lends = can('CHECK_IN', 'CHECKOUT');
  const [activeTab, setActiveTab] = useState<DeskTab>(show === 'ready' ? 'reservations' : lends ? 'loans' : 'fines');
  const [checkout, setCheckout] = useState<CheckoutPrefill | null>(null);
  const [returnBarcode, setReturnBarcode] = useState<string | null>(null);
  const [assessReaderId, setAssessReaderId] = useState<string | null>(null);
  const [waiveFines, setWaiveFines] = useState<FineDto[]>(NO_FINES);
  const location = useLocation();
  const linkedCard = (location.state as DeskLinkState | null)?.cardNumber;
  const shortcut = location.state as { open?: DeskAction; at?: number } | null;
  useEffect(() => {
    if (shortcut?.open === 'checkout') setCheckout({});
    if (shortcut?.open === 'return') setReturnBarcode('');
  }, [shortcut?.open, shortcut?.at]);
  const [showPolicy, setShowPolicy] = useState(false);
  const [showKiosk, setShowKiosk] = useState(false);

  const stats = useCirculationStats();
  const policy = useCirculationPolicy();
  const allFines = useFines('all', can('FINES')); // outstanding total for the fines tile (shared with the Fines tab's default view)
  const waivers = useWaiverRequests(can('FINES'));
  const waiting = waivers.data?.filter((r) => r.status === 'PENDING').length;
  const currency = policy.data?.currencyCode || 'INR';

  const expirySweep = useMutation({
    mutationFn: () => api.circulation.processExpiries(orgId!, libraryId!),
    onSuccess: (result) => {
      showToast(
        `Expiry sweep finished: ${result.expiredCount} expired holds released, ${result.reassignedCount} reassigned.`,
        'info',
      );
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to run expiry sweep', 'error'),
  });

  const overdueSweep = useMutation({
    mutationFn: () => api.jobs.runOverdueFines(orgId!, libraryId!),
    onSuccess: (result) => {
      showToast(
        `Overdue sweep completed! ${result.metrics?.finesGeneratedCount || 0} fine(s) generated (${currency} ${(
          result.metrics?.totalFineAmount || 0
        ).toFixed(2)}).`,
        'success',
      );
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to execute overdue sweep', 'error'),
  });

  const reminderRun = useMutation({
    mutationFn: () => api.jobs.runDueDateReminders(orgId!, libraryId!),
    onSuccess: (result) => {
      const dueSoon = result.metrics?.dueSoonSent || 0;
      const overdue = result.metrics?.overdueSent || 0;
      showToast(
        dueSoon + overdue === 0
          ? 'No reminders were due: everyone has already been reminded.'
          : `Sent ${dueSoon} due-soon and ${overdue} overdue reminder${dueSoon + overdue === 1 ? '' : 's'}.`,
        'success',
      );
    },
    onError: (err: Error) => showToast(err.message || 'Reminders could not be sent', 'error'),
  });

  const openCheckout = (prefill: CheckoutPrefill = {}) => setCheckout(prefill);
  const openAssess = (readerId = '') => setAssessReaderId(readerId);

  const statsFailed = stats.isError && !stats.data;
  const s = stats.data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {showKiosk && (
        <Suspense fallback={null}>
          <KioskDialog onClose={() => setShowKiosk(false)} />
        </Suspense>
      )}
      {/* Header & desk actions */}
      <div className="page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ArrowRightLeft size={24} color="var(--accent-text)" /> Circulation Desk
          </h1>
          <p>Process walk-in checkouts, fast returns, 72-hour hold queues, member fines, and audit trails</p>
        </div>
        <div className="head-actions" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {can() && (
            <Button
              variant="secondary"
              onClick={() => overdueSweep.mutate()}
              disabled={overdueSweep.isPending}
              iconLeft={<Play size={14} />}
            >
              {overdueSweep.isPending ? 'Sweeping...' : 'Run Daily Overdue Sweep'}
            </Button>
          )}
          {can() && (
            <Button
              variant="secondary"
              onClick={() => expirySweep.mutate()}
              disabled={expirySweep.isPending}
              iconLeft={<Clock size={14} />}
            >
              {expirySweep.isPending ? 'Sweeping...' : '72h Expiry Sweep'}
            </Button>
          )}
          {can() && (
            <Button
              variant="secondary"
              onClick={() => reminderRun.mutate()}
              disabled={reminderRun.isPending}
              iconLeft={<BellRing size={14} />}
              title="Send due-soon and overdue reminders that haven't gone out yet"
            >
              {reminderRun.isPending ? 'Sending...' : 'Send Due Reminders'}
            </Button>
          )}
          {can() && (
            <Button variant="secondary" onClick={() => setShowKiosk(true)} iconLeft={<MonitorSmartphone size={14} />}>
              Self-Checkout
            </Button>
          )}
          {can('CHECK_IN') && (
            <Button variant="secondary" onClick={() => setReturnBarcode('')} iconLeft={<CheckCircle2 size={14} />}>
              Fast Return
            </Button>
          )}
          {can('CHECKOUT') && (
            <Button variant="primary" onClick={() => openCheckout()} iconLeft={<Plus size={14} />}>
              Walk-in Checkout
            </Button>
          )}
          {can() && (
            <Button
              variant="ghost"
              onClick={() => setShowPolicy(true)}
              iconLeft={<Settings size={15} />}
              aria-label="Circulation policy settings"
            />
          )}
        </div>
      </div>

      {/* KPI tiles: placeholders until loaded, a dash if they couldn't load */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '16px' }}>
        {lends && (
          <>
            <KpiCard
              loading={stats.isPending}
              label="Active Loans"
              value={statsFailed ? '—' : String(s?.activeLoansCount ?? 0)}
              caption={statsFailed ? "Couldn't load" : 'Currently checked out by readers'}
              icon={<BookOpen size={20} />}
            />
            <KpiCard
              loading={stats.isPending}
              label="Overdue Loans"
              value={statsFailed ? '—' : String(s?.overdueLoansCount ?? 0)}
              caption={
                statsFailed
                  ? "Couldn't load"
                  : (s?.overdueLoansCount ?? 0) > 0
                    ? 'Accruing daily overdue fines'
                    : 'All loans in good standing'
              }
              icon={
                <AlertTriangle
                  size={20}
                  color={(s?.overdueLoansCount ?? 0) > 0 ? 'var(--status-danger-text)' : undefined}
                />
              }
            />
            <KpiCard
              loading={stats.isPending}
              label="Ready on Hold Shelf"
              value={statsFailed ? '—' : String(s?.readyForPickupCount ?? 0)}
              caption={statsFailed ? "Couldn't load" : '72-hour pickup countdown running'}
              icon={
                <Clock size={20} color={(s?.readyForPickupCount ?? 0) > 0 ? 'var(--status-warning-text)' : undefined} />
              }
            />
          </>
        )}
        {can('FINES') && (
          <KpiCard
            loading={allFines.isPending}
            label="Total Outstanding Fines"
            value={allFines.data ? `${currency} ${allFines.data.totalOutstanding.toFixed(2)}` : '—'}
            caption={allFines.data ? `${allFines.data.total} fine records in ledger` : "Couldn't load"}
            icon={
              <Receipt
                size={20}
                color={(allFines.data?.totalOutstanding ?? 0) > 0 ? 'var(--status-danger-text)' : undefined}
              />
            }
          />
        )}
      </div>

      {/* Barcode quick actions */}
      <Card
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '16px',
          padding: '16px 20px',
          background: 'var(--canvas-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 300px' }}>
          <Barcode size={22} color="var(--accent-text)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: '13px' }}>Circulation Desk Barcode Scanner</div>
            <div style={{ fontSize: '12px', color: 'var(--muted)' }}>
              Scan copy barcodes to check out, return, or assess fees immediately
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {can('FINES') && (
            <Button size="sm" variant="secondary" onClick={() => openAssess()} iconLeft={<Receipt size={14} />}>
              Assess Fine
            </Button>
          )}
          {can('CHECKOUT') && (
            <Button size="sm" variant="primary" onClick={() => openCheckout()} iconLeft={<Plus size={14} />}>
              Checkout Copy
            </Button>
          )}
          {can('CHECK_IN') && (
            <Button size="sm" variant="secondary" onClick={() => setReturnBarcode('')} iconLeft={<CheckCircle2 size={14} />}>
              Return Copy
            </Button>
          )}
        </div>
      </Card>

      {/* Member lookup by library card */}
      {can('CHECKOUT', 'FINES', 'MEMBERS') && (
        <CardLookupPanel
          orgId={orgId}
          libraryId={libraryId}
          openCard={linkedCard}
          openKey={location.key}
          onCheckoutForReader={(reader) =>
            openCheckout({ readerId: reader.userId, readerLabel: `${reader.name} · card ${reader.cardNumber}` })
          }
          onAssessFineForReader={(userId) => openAssess(userId)}
          can={can}
        />
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--border)',
          paddingBottom: '8px',
        }}
      >
        <Tabs
          tabs={[
            ...(lends
              ? [
                  { id: 'loans', label: 'Active & Recent Loans' },
                  { id: 'reservations', label: 'Hold Waitlist & Ready Copies' },
                ]
              : []),
            ...(can('FINES')
              ? [
                  { id: 'fines', label: allFines.data ? `Fines & Waivers (${allFines.data.total})` : 'Fines & Waivers' },
                  { id: 'waivers', label: 'Waiver Requests', count: waiting || undefined },
                ]
              : []),
            ...(can() ? [{ id: 'audit', label: 'System Audit Logs' }] : []),
          ]}
          activeTab={activeTab}
          onChange={(tab) => setActiveTab(tab as DeskTab)}
        />
      </div>

      {activeTab === 'loans' && (
        <LoansTab
          onReturn={(barcode) => setReturnBarcode(barcode)}
          initialFilter={show === 'overdue' ? 'OVERDUE' : show === 'due-today' ? 'DUE_TODAY' : undefined}
        />
      )}
      {activeTab === 'reservations' && (
        <ReservationsTab
          initialFilter={show === 'ready' ? 'READY_FOR_PICKUP' : undefined}
          onCheckoutHold={(res: ReservationDto) =>
            openCheckout({
              barcode: res.assignedBarcode ?? '',
              readerId: res.readerUserId,
              readerLabel: `Reader on this hold (${readerLabel(res)})`,
              reservationId: res.reservationId,
            })
          }
        />
      )}
      {activeTab === 'fines' && can('FINES') && <FinesTab currency={currency} onAssess={() => openAssess()} onWaive={setWaiveFines} />}
      {activeTab === 'waivers' && <WaiverRequestsTab query={waivers} currency={currency} />}
      {activeTab === 'audit' && <AuditTab />}

      <CheckoutDialog isOpen={checkout !== null} prefill={checkout ?? NO_PREFILL} onClose={() => setCheckout(null)} />
      <ReturnDialog isOpen={returnBarcode !== null} barcode={returnBarcode ?? ''} onClose={() => setReturnBarcode(null)} />
      <AssessFineDialog
        isOpen={assessReaderId !== null}
        readerId={assessReaderId ?? ''}
        currency={currency}
        onClose={() => setAssessReaderId(null)}
      />
      <WaiveFineDialog fines={waiveFines} currency={currency} onClose={() => setWaiveFines(NO_FINES)} />
      <PolicyDialog isOpen={showPolicy} policy={policy.data} onClose={() => setShowPolicy(false)} />
    </div>
  );
};

const NO_PREFILL: CheckoutPrefill = {};
const NO_FINES: FineDto[] = [];
