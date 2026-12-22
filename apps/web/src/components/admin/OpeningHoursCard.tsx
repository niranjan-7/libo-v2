import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClosureDto, DayHoursDto, OpeningHoursDto } from '@library/contracts';
import { CalendarClock, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { DAY_NAMES, openingHoursKey, useOpeningHours } from '../opening-hours/openingHours';
import { circulationKey } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';

const USUAL: DayHoursDto = { opensAt: '09:00', closesAt: '18:00' };
/** Shown Monday first; the API counts from Sunday. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

interface DayForm extends DayHoursDto {
  open: boolean;
}

const toForm = (hours: OpeningHoursDto): DayForm[] =>
  DAY_NAMES.map((_, i) => {
    const day = hours.configured ? hours.weekly[i] : i === 0 ? null : USUAL;
    return { ...(day ?? USUAL), open: day !== null };
  });

/** Weekly hours and holidays for a branch. Due dates and fines skip the closed days. */
export const OpeningHoursCard: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const { query } = useOpeningHours();
  return (
    <Card style={{ padding: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
        <div style={{ padding: '8px', borderRadius: '8px', background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          <CalendarClock size={18} />
        </div>
        <div>
          <h2 style={{ fontSize: '17px', fontWeight: 700, margin: 0 }}>Opening Hours & Holidays</h2>
          <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
            Books are never due on a closed day, and closed days add no overdue fines.
          </span>
        </div>
      </div>
      <SectionStatus query={query} loadingMessage="Loading opening hours...">
        {(hours) => <HoursForm hours={hours} canEdit={canEdit} />}
      </SectionStatus>
    </Card>
  );
};

const HoursForm: React.FC<{ hours: OpeningHoursDto; canEdit: boolean }> = ({ hours, canEdit }) => {
  const { orgId, libraryId } = useOpeningHours();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [days, setDays] = useState(() => toForm(hours));
  const [closures, setClosures] = useState<ClosureDto[]>(hours.closures);

  useEffect(() => {
    setDays(toForm(hours));
    setClosures(hours.closures);
  }, [hours]);

  const save = useMutation({
    mutationFn: () =>
      api.openingHours.update(orgId!, libraryId!, {
        weekly: days.map(({ open, opensAt, closesAt }) => (open ? { opensAt, closesAt } : null)),
        closures,
      }),
    onSuccess: ({ movedLoans, ...saved }) => {
      queryClient.setQueryData(openingHoursKey(orgId, libraryId), saved);
      if (movedLoans > 0) {
        void queryClient.invalidateQueries({ queryKey: circulationKey(orgId, libraryId) });
        void queryClient.invalidateQueries({ queryKey: ['myCirculation', orgId, libraryId] });
      }
      const moved =
        movedLoans > 0 ? ` ${movedLoans} due ${movedLoans === 1 ? 'date' : 'dates'} moved to the next open day.` : '';
      showToast(`Opening hours saved.${moved}`, 'success');
    },
    onError: (err: Error) => showToast(err.message || "The opening hours couldn't be saved", 'error'),
  });

  const setDay = (i: number, patch: Partial<DayForm>) =>
    setDays((prev) => prev.map((d, n) => (n === i ? { ...d, ...patch } : d)));
  const setClosure = (i: number, patch: Partial<ClosureDto>) =>
    setClosures((prev) => prev.map((c, n) => (n === i ? { ...c, ...patch } : c)));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {!hours.configured && (
        <p style={{ margin: '0 0 14px', fontSize: '13px' }}>
          No hours are set yet, so every day counts as open. Check the suggested hours below and save.
        </p>
      )}
      <fieldset
        disabled={!canEdit || save.isPending}
        style={{
          border: 'none',
          margin: 0,
          padding: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))',
          gap: '24px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h3 style={{ fontSize: '14px', margin: 0 }}>Every week</h3>
          {DISPLAY_ORDER.map((i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '4px 8px', flexWrap: 'wrap', minHeight: '42px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '0 0 104px', fontSize: '13px' }}>
                <input type="checkbox" checked={days[i].open} onChange={(e) => setDay(i, { open: e.target.checked })} />
                {DAY_NAMES[i]}
              </label>
              {days[i].open ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 240px', maxWidth: '300px' }}>
                  <TextInput
                    type="time"
                    required
                    aria-label={`${DAY_NAMES[i]} opens at`}
                    value={days[i].opensAt}
                    onChange={(e) => setDay(i, { opensAt: e.target.value })}
                  />
                  <span style={{ fontSize: '13px', color: 'var(--muted)' }}>to</span>
                  <TextInput
                    type="time"
                    required
                    aria-label={`${DAY_NAMES[i]} closes at`}
                    value={days[i].closesAt}
                    onChange={(e) => setDay(i, { closesAt: e.target.value })}
                  />
                </div>
              ) : (
                <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Closed</span>
              )}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <h3 style={{ fontSize: '14px', margin: 0 }}>Holidays and closures</h3>
          {closures.length === 0 && (
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>None added.</p>
          )}
          {closures.map((c, i) => (
            <div
              key={i}
              role="group"
              aria-label={c.name || `Closure ${i + 1}`}
              style={{ border: '1px solid var(--border)', borderRadius: '10px', padding: '10px', display: 'grid', gap: '8px' }}
            >
              <div style={{ display: 'flex', gap: '8px' }}>
                <TextInput
                  required
                  maxLength={100}
                  placeholder="Name, e.g. Diwali"
                  aria-label="Closure name"
                  value={c.name}
                  onChange={(e) => setClosure(i, { name: e.target.value })}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${c.name || 'closure'}`}
                  onClick={() => setClosures((prev) => prev.filter((_, n) => n !== i))}
                  iconLeft={<Trash2 size={14} />}
                />
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <TextInput
                  type="date"
                  required
                  aria-label="First day closed"
                  value={c.startDate}
                  onChange={(e) =>
                    setClosure(i, {
                      startDate: e.target.value,
                      // Most closures are one day, so the last day follows until it's set later.
                      endDate: !c.endDate || c.endDate === c.startDate || c.endDate < e.target.value ? e.target.value : c.endDate,
                    })
                  }
                />
                <span style={{ fontSize: '13px', color: 'var(--muted)' }}>to</span>
                <TextInput
                  type="date"
                  required
                  aria-label="Last day closed"
                  min={c.startDate || undefined}
                  value={c.endDate}
                  onChange={(e) => setClosure(i, { endDate: e.target.value })}
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                <input type="checkbox" checked={c.yearly} onChange={(e) => setClosure(i, { yearly: e.target.checked })} />
                Same dates every year
              </label>
            </div>
          ))}
          {canEdit && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              iconLeft={<Plus size={14} />}
              onClick={() => setClosures((prev) => [...prev, { name: '', startDate: '', endDate: '', yearly: false }])}
              style={{ alignSelf: 'flex-start' }}
            >
              Add closure
            </Button>
          )}
        </div>
      </fieldset>
      {canEdit && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
          <Button type="submit" variant="primary" disabled={save.isPending} iconLeft={<Save size={15} />}>
            {save.isPending ? 'Saving...' : 'Save Opening Hours'}
          </Button>
        </div>
      )}
    </form>
  );
};
