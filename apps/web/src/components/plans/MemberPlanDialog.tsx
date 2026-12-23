import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MemberPlanDto } from '@library/contracts';
import { api } from '../../api/client';
import { useCirculationPolicy, useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { plansKey, usePlans } from './PlansCard';
import { finesText, limitsText, planEndText, priceText } from './planText';

/** Staff give, renew or take away a member's plan. */
export const MemberPlanDialog: React.FC<{
  userId: string;
  name: string;
  current: MemberPlanDto | null;
  onClose: () => void;
  onSaved: () => void;
}> = ({ userId, name, current, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const currency = useCirculationPolicy().data?.currencyCode ?? 'INR';
  const query = usePlans();
  const [planId, setPlanId] = useState(current?.planId ?? '');
  const save = useMutation({
    mutationFn: () => api.plans.assign(orgId!, libraryId!, userId, planId || null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: plansKey(orgId, libraryId) });
      onSaved();
    },
  });
  return (
    <Dialog isOpen onClose={onClose} title={`${name}'s plan`} description={current ? `${current.name}, ${planEndText(current)}` : 'No plan now'}>
      <SectionStatus query={query} loadingMessage="Loading plans...">
        {(all) => {
          const plans = all.filter((p) => p.active || p.planId === current?.planId);
          const plan = plans.find((p) => p.planId === planId);
          return (
            <form
              className="stack-form"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <FormField label="Plan" htmlFor="member-plan">
                <Select
                  id="member-plan"
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  options={[{ value: '', label: 'No plan (usual lending rules)' }, ...plans.map((p) => ({ value: p.planId, label: p.name }))]}
                />
              </FormField>
              {plan && (
                <p className="home-empty">
                  {[limitsText(plan), finesText(plan), priceText(plan, currency)].filter(Boolean).join('. ')}.
                  {plan.fee > 0 && ' Take the fee at the desk: the wallet is not charged.'}
                </p>
              )}
              {plans.length === 0 && <p className="home-empty">There are no plans yet. An owner or admin adds them in Branch Settings.</p>}
              {save.isError && (
                <p role="alert" className="form-problem">
                  {(save.error as Error).message}
                </p>
              )}
              <div className="dialog-actions">
                <Button type="button" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={save.isPending || (!planId && !current)}>
                  {save.isPending ? 'Saving...' : planId && planId === current?.planId ? 'Renew plan' : 'Save'}
                </Button>
              </div>
            </form>
          );
        }}
      </SectionStatus>
    </Dialog>
  );
};
