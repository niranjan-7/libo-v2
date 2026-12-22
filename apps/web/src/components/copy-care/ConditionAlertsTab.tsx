import React, { useState } from 'react';
import { UseQueryResult } from '@tanstack/react-query';
import { ConditionAlertDto, CopyCondition } from '@library/contracts';
import { api } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { Button } from '../ui/Button';
import { FormField, Select } from '../ui/Input';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { CareTable, CopyCell } from './CareTable';
import { CONDITIONS, useCopyCareAction } from './queries';

/** Copies that keep coming back worse. */
export const ConditionAlertsTab: React.FC<{ query: UseQueryResult<ConditionAlertDto[]> }> = ({ query }) => {
  const { run, start, isPending } = useCopyCareAction();
  const [asking, setAsking] = useState<{ alert: ConditionAlertDto; decision: 'REPAIRED' | 'DISMISSED' } | null>(null);
  const [condition, setCondition] = useState<CopyCondition>(CopyCondition.GOOD);

  return (
    <>
      <SectionStatus query={query} loadingMessage="Loading condition alerts...">
        {(alerts) =>
          alerts.length === 0 ? (
            <EmptyState title="No copies need a look" description="A copy shows up here once its condition has got worse at least twice." />
          ) : (
            <CareTable headings={['Copy', 'Condition now', 'Got worse', 'Last time', 'What to do']}>
              {alerts.map((a) => (
                <tr key={a.copyId}>
                  <CopyCell title={a.bookTitle} barcode={a.barcode} />
                  <td>{CONDITIONS[a.condition]}</td>
                  <td>
                    {a.timesWorse} times
                    {a.timesDamaged > 0 && (
                      <div className="care-note">
                        damaged {a.timesDamaged === 1 ? 'once' : `${a.timesDamaged} times`}
                      </div>
                    )}
                  </td>
                  <td>{formatDate(a.lastWorseAt)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <Button size="sm" onClick={() => setAsking({ alert: a, decision: 'REPAIRED' })}>
                        Repaired
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isPending}
                        onClick={() =>
                          start((o, l) => api.copyCare.resolveAlert(o, l, a.copyId, { decision: 'REPLACE' }), 'Replacement requested.')
                        }
                      >
                        Replace
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setAsking({ alert: a, decision: 'DISMISSED' })}>
                        Dismiss
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </CareTable>
          )
        }
      </SectionStatus>
      {asking && (
        <PromptDialog
          title={asking.decision === 'REPAIRED' ? 'Record a repair' : 'Dismiss this alert'}
          description={`${asking.alert.bookTitle} (${asking.alert.barcode})`}
          label={asking.decision === 'REPAIRED' ? 'What was done (optional)' : 'Why?'}
          optional={asking.decision === 'REPAIRED'}
          confirmLabel={asking.decision === 'REPAIRED' ? 'Save repair' : 'Dismiss alert'}
          onConfirm={(note) =>
            run(
              (o, l) =>
                api.copyCare.resolveAlert(o, l, asking.alert.copyId, {
                  decision: asking.decision,
                  note: note || undefined,
                  ...(asking.decision === 'REPAIRED' ? { condition } : {}),
                }),
              asking.decision === 'REPAIRED' ? 'Repair recorded.' : 'Alert dismissed.',
            )
          }
          onClose={() => setAsking(null)}
        >
          {asking.decision === 'REPAIRED' && (
            <FormField label="Condition now" htmlFor="repaired-condition">
              <Select
                id="repaired-condition"
                value={condition}
                onChange={(e) => setCondition(e.target.value as CopyCondition)}
                options={Object.entries(CONDITIONS).map(([value, label]) => ({ value, label }))}
              />
            </FormField>
          )}
        </PromptDialog>
      )}
    </>
  );
};
