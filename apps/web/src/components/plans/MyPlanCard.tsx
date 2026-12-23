import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MembershipPlanDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { myCirculationKey } from '../circulation/useMyCirculation';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { NoticeBox } from '../ui/Notice';
import { useToast } from '../ui/Toast';
import { finesText, limitsText, planEndText, priceText } from './planText';

/** The reader's plan, and the ones they can take, paid from their wallet. Absent where a library has no plans. */
export const MyPlanCard: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<MembershipPlanDto | null>(null);
  const key = ['my-plan', orgId, libraryId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => api.plans.mine(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  if (!data || (!data.current && data.plans.length === 0)) return null;
  const { current, plans, canRenew, walletBalance, currencyCode } = data;
  const money = (n: number) => `${currencyCode} ${n.toFixed(2)}`;
  const mine = plans.find((p) => p.planId === current?.planId);
  const others = plans.filter((p) => p.planId !== current?.planId);
  const renewing = chosen?.planId === current?.planId;
  const short = !!chosen && chosen.fee > walletBalance;

  return (
    <Card>
      <div className="stack-form">
        <div className="card-title-row">
          <div>
            <h2>Membership plan</h2>
            <small>{current ? `${current.name}, ${planEndText(current)}` : 'You have no plan. The usual lending rules apply.'}</small>
          </div>
          {canRenew && mine && (
            <Button variant="primary" size="sm" onClick={() => setChosen(mine)}>
              Renew plan
            </Button>
          )}
        </div>
        {current?.ended && (
          <NoticeBox variant="warn">
            You can't borrow or place holds until you {canRenew ? 'renew it or choose another plan' : 'choose another plan or ask at the desk'}.
          </NoticeBox>
        )}
        {others.length > 0 && (
          <ul className="plain-list">
            {others.map((p) => (
              <li key={p.planId}>
                <div>
                  <strong>{p.name}</strong>
                  <p>{limitsText(p)}</p>
                  {finesText(p) && <p>{finesText(p)}</p>}
                  <small>{priceText(p, currencyCode)}</small>
                </div>
                <Button size="sm" aria-label={`Choose ${p.name}`} onClick={() => setChosen(p)}>
                  Choose
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {chosen && (
        <ConfirmDialog
          title={renewing ? `Renew ${chosen.name}?` : `Choose ${chosen.name}?`}
          description={[limitsText(chosen), finesText(chosen), priceText(chosen, currencyCode)].filter(Boolean).join('. ') + '.'}
          confirmLabel={chosen.fee > 0 ? `Pay ${money(chosen.fee)}` : renewing ? 'Renew' : 'Choose'}
          onClose={() => setChosen(null)}
          onConfirm={async () => {
            await api.plans.choose(orgId!, libraryId!, chosen.planId);
            setChosen(null);
            showToast(renewing ? 'Plan renewed.' : `You're now on the ${chosen.name} plan.`, 'success');
            void queryClient.invalidateQueries({ queryKey: key });
            void queryClient.invalidateQueries({ queryKey: myCirculationKey(orgId, libraryId) });
          }}
        >
          {current && !renewing && !current.ended && (
            <NoticeBox variant="warn">
              This replaces your {current.name} plan today. Time left on it isn't refunded.
            </NoticeBox>
          )}
          {chosen.fee > 0 && (
            <p className={short ? 'form-problem' : 'home-empty'}>
              Your wallet has {money(walletBalance)}.{short && ' Top it up under My Loans & Holds first.'}
            </p>
          )}
        </ConfirmDialog>
      )}
    </Card>
  );
};
