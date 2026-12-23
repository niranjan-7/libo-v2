import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MembershipPlanDto, SavePlanRequest } from '@library/contracts';
import { IdCard, Plus } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { circulationKey, useCirculationPolicy, useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';
import { finesText, limitsText, priceText } from './planText';

export const plansKey = (orgId?: string, libraryId?: string) => ['plans', orgId, libraryId];

export function usePlans() {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: plansKey(orgId, libraryId),
    queryFn: ({ signal }) => withSignal(signal, () => api.plans.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
}

/** Branch settings: the membership plans readers can take. */
export const PlansCard: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const currency = useCirculationPolicy().data?.currencyCode ?? 'INR';
  const [editing, setEditing] = useState<MembershipPlanDto | 'new' | null>(null);
  const query = usePlans();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: plansKey(orgId, libraryId) }),
      queryClient.invalidateQueries({ queryKey: [...circulationKey(orgId, libraryId), 'fineRules'] }), // lists the plans too
    ]);
  const setOpen = useMutation({
    mutationFn: (p: MembershipPlanDto) => api.plans.setOpen(orgId!, libraryId!, p.planId, !p.active),
    onSuccess: refresh,
    onError: (err: Error) => showToast(err.message, 'error'),
  });

  return (
    <Card style={{ padding: '24px' }}>
      <div className="stack-form">
        <div className="card-title-row">
          <IdCard size={18} />
          <div>
            <h2>Membership Plans</h2>
            <small>A plan sets a member's limits. Members without one follow the lending rules below. Late fines by plan are set under Late Fines &amp; Events.</small>
          </div>
          <Button size="sm" iconLeft={<Plus size={14} />} onClick={() => setEditing('new')}>
            New plan
          </Button>
        </div>
        <SectionStatus query={query} loadingMessage="Loading plans...">
          {(plans) =>
            plans.length === 0 ? (
              <p className="home-empty">No plans yet. Everyone borrows by the same rules.</p>
            ) : (
              <ul className="plain-list">
                {plans.map((p) => (
                  <li key={p.planId}>
                    <div>
                      <strong>{p.name}</strong> {!p.active && <Pill variant="neutral">Closed</Pill>}
                      <p>{limitsText(p)}</p>
                      {finesText(p) && <p>{finesText(p)}</p>}
                      <small>
                        {priceText(p, currency)} · {p.members} {p.members === 1 ? 'member' : 'members'}
                      </small>
                    </div>
                    <div className="row-actions">
                      <Button size="sm" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${p.active ? (p.members ? 'Close' : 'Delete') : 'Open again'}: ${p.name}`}
                        disabled={setOpen.isPending}
                        onClick={() => setOpen.mutate(p)}
                      >
                        {p.active ? (p.members ? 'Close' : 'Delete') : 'Open again'}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </SectionStatus>
      </div>
      {editing && (
        <PlanDialog
          plan={editing === 'new' ? null : editing}
          currency={currency}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
    </Card>
  );
};

const PlanDialog: React.FC<{ plan: MembershipPlanDto | null; currency: string; onClose: () => void; onSaved: () => void }> = ({
  plan,
  currency,
  onClose,
  onSaved,
}) => {
  const { orgId, libraryId } = useDeskIds();
  const [form, setForm] = useState({
    name: plan?.name ?? '',
    maxLoans: String(plan?.maxLoans ?? 5),
    maxHolds: String(plan?.maxHolds ?? 3),
    loanDays: String(plan?.loanDays ?? 21),
    fee: String(plan?.fee ?? 0),
    validMonths: plan ? String(plan.validMonths ?? '') : '12',
  });
  const save = useMutation({
    mutationFn: async () => {
      const body: SavePlanRequest = {
        name: form.name,
        maxLoans: Number(form.maxLoans),
        maxHolds: Number(form.maxHolds),
        loanDays: Number(form.loanDays),
        fee: Number(form.fee),
        validMonths: form.validMonths === '' ? null : Number(form.validMonths),
      };
      await (plan ? api.plans.update(orgId!, libraryId!, plan.planId, body) : api.plans.create(orgId!, libraryId!, body));
    },
    onSuccess: onSaved,
  });
  const number = (field: keyof typeof form, label: string, min: number, max: number, hint?: string) => (
    <FormField label={label} hint={hint} htmlFor={`plan-${field}`}>
      <TextInput
        id={`plan-${field}`}
        type="number"
        min={min}
        max={max}
        step={field === 'fee' ? '0.01' : 1}
        required={field !== 'validMonths'}
        value={form[field]}
        onChange={(e) => setForm({ ...form, [field]: e.target.value })}
      />
    </FormField>
  );
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={plan ? `Edit ${plan.name}` : 'New plan'}
      description={plan?.members ? 'New limits apply at once to everyone on it. End dates already set stay.' : undefined}
    >
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormField label="Name" required htmlFor="plan-name">
          <TextInput id="plan-name" required maxLength={60} placeholder="Student" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </FormField>
        <div className="two-fields">
          {number('maxLoans', 'Books at a time', 0, 100)}
          {number('loanDays', 'Loan length (days)', 1, 365)}
          {number('maxHolds', 'Holds at a time', 0, 100)}
          {number('fee', `Fee (${currency})`, 0, 1000000, 'For each period; 0 is free')}
          {number('validMonths', 'Lasts (months)', 1, 60, 'Empty: never runs out')}
        </div>
        {save.isError && (
          <p role="alert" className="form-problem">
            {(save.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save plan'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
