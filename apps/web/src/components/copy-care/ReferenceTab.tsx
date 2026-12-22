import React, { useState } from 'react';
import { UseQueryResult } from '@tanstack/react-query';
import { OrgRole, ReferenceReason, ReferenceRules, ReferenceSuggestionsDto } from '@library/contracts';
import { api } from '../../api/client';
import { referenceApi } from '../../api/engagement';
import { useAuth } from '../../context/AuthContext';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { Button } from '../ui/Button';
import { FormField, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { CareTable, CopyCell } from './CareTable';
import { useCopyCareAction } from './queries';

const WHY: Record<ReferenceReason, string> = {
  SHORT: 'Short, a comic or a magazine',
  DEMAND: 'Many wait for the only copy',
  QUICK: 'Usually back within days',
  WORN: 'Often comes back worse',
};
const RULES: { field: keyof ReferenceRules; label: string; hint?: string; min: number; max: number }[] = [
  { field: 'shortPages', label: 'Short means fewer pages than', min: 0, max: 1000 },
  { field: 'quickDays', label: 'Quick means back within (days)', min: 0, max: 60 },
  { field: 'wornTimes', label: 'Came back worse at least (times)', min: 1, max: 50 },
  { field: 'queueLength', label: 'Readers waiting for the only copy', min: 1, max: 100 },
  { field: 'minScore', label: 'Lowest score to suggest', hint: 'Short and demand give 40 points, quick and worn 30', min: 10, max: 140 },
];

/** Copies that might be better kept in the library, for staff to accept or dismiss. */
export const ReferenceTab: React.FC<{ query: UseQueryResult<ReferenceSuggestionsDto>; onSelectBook: (bookId: string) => void }> = ({ query, onSelectBook }) => {
  const { currentRole } = useAuth();
  const isAdmin = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  const { start, isPending, run } = useCopyCareAction();
  const [rules, setRules] = useState<ReferenceRules | null>(null);
  return (
    <div className="stack-form">
      <div className="card-title-row">
        <div>
          <p className="home-empty">
            A copy that is read here only can't be borrowed or reserved. These might be worth it. To change any other copy, select it in Copy Inventory.
          </p>
        </div>
        {isAdmin && query.data && (
          <Button size="sm" onClick={() => setRules(query.data!.rules)}>
            Change the rules
          </Button>
        )}
      </div>
      <SectionStatus query={query} loadingMessage="Looking through the collection...">
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState title="Nothing to suggest" description="No copy meets the rules right now." />
          ) : (
            <CareTable headings={['Copy', 'Why', 'Score', 'Shelf', '']}>
              {items.map((c) => (
                <tr key={c.copyId}>
                  <CopyCell title={c.bookTitle} barcode={c.barcode} onOpen={() => onSelectBook(c.bookId)} />
                  <td>
                    <div className="row-actions">
                      {c.reasons.map((r) => (
                        <Pill key={r}>{WHY[r]}</Pill>
                      ))}
                    </div>
                  </td>
                  <td>{c.score}</td>
                  <td>{c.shelfCode}</td>
                  <td>
                    <div className="row-actions">
                      <Button
                        size="sm"
                        disabled={isPending}
                        aria-label={`Keep ${c.barcode} in the library`}
                        onClick={() =>
                          start((o, l) => api.inventory.updateCopies(o, l, { copyIds: [c.copyId], referenceOnly: true }), `${c.barcode} is read here only now.`)
                        }
                      >
                        Keep here
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        aria-label={`Dismiss ${c.barcode}`}
                        onClick={() => start((o, l) => referenceApi.dismiss(o, l, c.copyId), "Dismissed. It won't be suggested again for six months.")}
                      >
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
      {rules && (
        <ConfirmDialog
          title="When to suggest a copy"
          confirmLabel="Save"
          onConfirm={async () => {
            await run((o, l) => referenceApi.saveRules(o, l, rules), 'Rules saved.');
            setRules(null);
          }}
          onClose={() => setRules(null)}
        >
          {RULES.map(({ field, label, hint, min, max }) => (
            <FormField key={field} label={label} hint={hint} htmlFor={`rule-${field}`}>
              <TextInput id={`rule-${field}`} type="number" required min={min} max={max} value={rules[field]} onChange={(e) => setRules({ ...rules, [field]: Number(e.target.value) })} />
            </FormField>
          ))}
        </ConfirmDialog>
      )}
    </div>
  );
};
