import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreateFineEventRequest, FineEventDto, FineRulesResponse } from '@library/contracts';
import { Plus, Receipt, Save, Trash2 } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDate, localDay } from '../../lib/dates';
import { circulationKey, useCirculationPolicy, useDeskIds } from '../circulation/desk/queries';
import { plansKey } from '../plans/PlansCard';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Select, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';

const grid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
  gap: '12px',
};

/** Grace period, caps, rates by format and plan, and fine events for a branch. */
export const FineRulesCard: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const { orgId, libraryId } = useDeskIds();
  const enabled = !!orgId && !!libraryId;
  const rules = useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'fineRules'],
    queryFn: ({ signal }) => withSignal(signal, () => api.fines.getRules(orgId!, libraryId!)),
    enabled,
  });
  const events = useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'fineEvents'],
    queryFn: ({ signal }) => withSignal(signal, () => api.fines.getEvents(orgId!, libraryId!)),
    enabled,
  });
  const policy = useCirculationPolicy().data;
  const currency = policy?.currencyCode ?? 'INR';

  return (
    <Card style={{ padding: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
        <div style={{ padding: '8px', borderRadius: '8px', background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
          <Receipt size={18} />
        </div>
        <div>
          <h2 style={{ fontSize: '17px', fontWeight: 700, margin: 0 }}>Late Fines & Events</h2>
          <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
            Changes apply from today. Fines already charged stay as they are.
          </span>
        </div>
      </div>
      <SectionStatus query={rules} loadingMessage="Loading fine rules...">
        {(data) => <RulesForm rules={data} canEdit={canEdit} currency={currency} normalRate={policy?.dailyOverdueFineRate} />}
      </SectionStatus>
      <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '24px 0' }} />
      <SectionStatus query={events} loadingMessage="Loading events...">
        {(data) => <Events events={data} canEdit={canEdit} currency={currency} />}
      </SectionStatus>
    </Card>
  );
};

const RulesForm: React.FC<{ rules: FineRulesResponse; canEdit: boolean; currency: string; normalRate?: number }> = ({
  rules,
  canEdit,
  currency,
  normalRate,
}) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [grace, setGrace] = useState('');
  const [max, setMax] = useState('');
  const [capAtCost, setCapAtCost] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [percents, setPercents] = useState<Record<string, string>>({});
  useEffect(() => {
    setGrace(String(rules.gracePeriodDays));
    setMax(rules.maxPerLoan === null ? '' : String(rules.maxPerLoan));
    setCapAtCost(rules.capAtReplacementCost);
    setRates(Object.fromEntries(rules.formatRates.map((r) => [r.format, String(r.dailyRate)])));
    setPercents(Object.fromEntries(rules.planRates.map((r) => [r.planId, String(r.percent)])));
  }, [rules]);

  const save = useMutation({
    mutationFn: () =>
      api.fines.updateRules(orgId!, libraryId!, {
        gracePeriodDays: Number(grace),
        maxPerLoan: max === '' ? null : Number(max),
        capAtReplacementCost: capAtCost,
        formatRates: Object.entries(rates)
          .filter(([, rate]) => rate !== '')
          .map(([format, rate]) => ({ format, dailyRate: Number(rate) })),
        planRates: Object.entries(percents)
          .filter(([, percent]) => percent !== '')
          .map(([planId, percent]) => ({ planId, percent: Number(percent) })),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData([...circulationKey(orgId, libraryId), 'fineRules'], saved);
      void queryClient.invalidateQueries({ queryKey: plansKey(orgId, libraryId) });
      showToast('Fine rules saved.', 'success');
    },
    onError: (err: Error) => showToast(err.message || "The fine rules couldn't be saved", 'error'),
  });
  // A format with a rate stays listed even when its last copy is gone.
  const formats = [...new Set([...rules.formats, ...rules.formatRates.map((r) => r.format)])];

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <fieldset disabled={!canEdit || save.isPending} className="plain-fieldset">
        <div style={grid}>
          <FormField label="Grace period (days)" hint="Open days overdue before fines start" htmlFor="fine-grace">
            <TextInput id="fine-grace" type="number" min={0} max={60} required value={grace} onChange={(e) => setGrace(e.target.value)} />
          </FormField>
          <FormField label={`Most a late loan can cost (${currency})`} hint="Leave empty for no limit" htmlFor="fine-max">
            <TextInput id="fine-max" type="number" min={0.01} step="0.01" value={max} onChange={(e) => setMax(e.target.value)} />
          </FormField>
        </div>
        <label className="check-row">
          <input type="checkbox" checked={capAtCost} onChange={(e) => setCapAtCost(e.target.checked)} />
          Never charge more than the book costs to replace
        </label>
        {formats.length > 0 && (
          <>
            <h3 style={{ fontSize: '14px', margin: '6px 0 0' }}>Daily rate by format ({currency})</h3>
            <div style={grid}>
              {formats.map((format) => (
                <FormField key={format} label={format} htmlFor={`rate-${format}`}>
                  <TextInput
                    id={`rate-${format}`}
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder={normalRate === undefined ? 'Normal rate' : `${normalRate} (normal rate)`}
                    value={rates[format] ?? ''}
                    onChange={(e) => setRates((prev) => ({ ...prev, [format]: e.target.value }))}
                  />
                </FormField>
              ))}
            </div>
          </>
        )}
        {rules.plans.length > 0 && (
          <>
            <div>
              <h3 style={{ fontSize: '14px', margin: '6px 0 0' }}>Late fines by membership plan (% of the usual)</h3>
              <span className="care-note">
                50 is half, 0 is no late fines. It counts for books borrowed on the plan, also if the member leaves it later.
              </span>
            </div>
            <div style={grid}>
              {rules.plans.map(({ planId, name }) => (
                <FormField key={planId} label={name} htmlFor={`plan-rate-${planId}`}>
                  <TextInput
                    id={`plan-rate-${planId}`}
                    type="number"
                    min={0}
                    max={200}
                    step={1}
                    placeholder="100 (usual)"
                    value={percents[planId] ?? ''}
                    onChange={(e) => setPercents((prev) => ({ ...prev, [planId]: e.target.value }))}
                  />
                </FormField>
              ))}
            </div>
          </>
        )}
        {canEdit && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button type="submit" variant="primary" iconLeft={<Save size={15} />}>
              {save.isPending ? 'Saving...' : 'Save Fine Rules'}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
};

const STATUS = {
  ACTIVE: { label: 'On now', color: 'green' },
  UPCOMING: { label: 'Coming up', color: 'blue' },
  ENDED: { label: 'Over', color: 'neutral' },
  CANCELLED: { label: 'Cancelled', color: 'neutral' },
} as const;

const describe = (e: FineEventDto, currency: string) =>
  e.kind === 'READ_AWAY'
    ? `Each book returned takes ${currency} ${e.amountPerBook} off, up to ${currency} ${e.maxPerReader} per reader`
    : `No new late fines${e.waiveUpTo ? `, and up to ${currency} ${e.waiveUpTo} of existing fines waived per reader` : ''}`;

const Events: React.FC<{ events: FineEventDto[]; canEdit: boolean; currency: string }> = ({ events, canEdit, currency }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [adding, setAdding] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: circulationKey(orgId, libraryId) });
  const cancel = useMutation({
    mutationFn: (e: FineEventDto) => api.fines.cancelEvent(orgId!, libraryId!, e.eventId),
    onSuccess: () => {
      showToast('Event cancelled.', 'success');
      void refresh();
    },
    onError: (err: Error) => showToast(err.message || "The event couldn't be cancelled", 'error'),
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <h3 style={{ fontSize: '15px', margin: 0 }}>Fine events</h3>
        {canEdit && !adding && (
          <Button size="sm" variant="secondary" iconLeft={<Plus size={14} />} onClick={() => setAdding(true)}>
            Plan an event
          </Button>
        )}
      </div>
      {adding && (
        <EventForm
          currency={currency}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            showToast('Event saved.', 'success');
            void refresh();
          }}
        />
      )}
      {events.length === 0 && !adding && (
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
          Plan a break from fines, or let readers read their fines away.
        </p>
      )}
      {events.map((e) => (
        <div key={e.eventId} className="event-row">
          <div style={{ flex: '1 1 260px' }}>
            <strong>{e.name}</strong> <Pill variant={STATUS[e.status].color}>{STATUS[e.status].label}</Pill>
            <div className="care-note">
              {formatDate(e.startsOn)} to {formatDate(e.endsOn)}. {describe(e, currency)}.
            </div>
          </div>
          {canEdit && (e.status === 'ACTIVE' || e.status === 'UPCOMING') && (
            <Button
              size="sm"
              variant="ghost"
              iconLeft={<Trash2 size={14} />}
              disabled={cancel.isPending}
              aria-label={`Cancel ${e.name}`}
              onClick={() => {
                if (confirm(`Cancel "${e.name}"? Fines it has already waived stay waived.`)) cancel.mutate(e);
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      ))}
    </div>
  );
};

const EventForm: React.FC<{ currency: string; onClose: () => void; onSaved: () => void }> = ({ currency, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const today = localDay(new Date());
  const [kind, setKind] = useState<FineEventDto['kind']>('READ_AWAY');
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState('');
  const [waiveUpTo, setWaiveUpTo] = useState('');
  const [perBook, setPerBook] = useState('');
  const [perReader, setPerReader] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body: CreateFineEventRequest =
        kind === 'READ_AWAY'
          ? { kind, name, startsOn, endsOn, amountPerBook: Number(perBook), maxPerReader: Number(perReader) }
          : { kind, name, startsOn, endsOn, ...(waiveUpTo === '' ? {} : { waiveUpTo: Number(waiveUpTo) }) };
      return api.fines.createEvent(orgId!, libraryId!, body);
    },
    onSuccess: onSaved,
  });
  const money = (id: string, label: string, value: string, set: (v: string) => void, hint?: string, required = true) => (
    <FormField label={`${label} (${currency})`} hint={hint} htmlFor={id}>
      <TextInput id={id} type="number" min={0.01} step="0.01" required={required} value={value} onChange={(e) => set(e.target.value)} />
    </FormField>
  );

  return (
    <form
      className="event-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div style={grid}>
        <FormField label="Kind of event" htmlFor="event-kind">
          <Select
            id="event-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as FineEventDto['kind'])}
            options={[
              { value: 'READ_AWAY', label: 'Read your fines away' },
              { value: 'AMNESTY', label: 'No new fines' },
            ]}
          />
        </FormField>
        <FormField label="Name" hint="Readers see this" htmlFor="event-name">
          <TextInput id="event-name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="First day" htmlFor="event-from">
          <TextInput id="event-from" type="date" required min={today} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </FormField>
        <FormField label="Last day" htmlFor="event-to">
          <TextInput id="event-to" type="date" required min={startsOn || today} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </FormField>
        {kind === 'READ_AWAY' ? (
          <>
            {money('event-book', 'Off per book returned', perBook, setPerBook)}
            {money('event-reader', 'Most per reader', perReader, setPerReader)}
          </>
        ) : (
          money('event-waive', 'Also waive existing fines up to', waiveUpTo, setWaiveUpTo, "Optional, per reader. This can't be taken back.", false)
        )}
      </div>
      {save.isError && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
          {(save.error as Error).message}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
        <Button type="button" variant="secondary" onClick={onClose}>
          Go back
        </Button>
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? 'Saving...' : 'Save event'}
        </Button>
      </div>
    </form>
  );
};
