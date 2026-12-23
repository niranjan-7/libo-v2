import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReportFrequency, ReportKind, ReportRecipientDto, ReportScheduleDto } from '@library/contracts';
import { CalendarClock, Plus } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDate, formatDateTime } from '../../lib/dates';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Select } from '../ui/Input';
import { NoticeBox } from '../ui/Notice';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';
import { REPORTS } from './ReportExports';

const FREQUENCIES: Record<ReportFrequency, { label: string; detail: string }> = {
  DAILY: { label: 'Every day', detail: 'the day before' },
  WEEKLY: { label: 'Every Monday', detail: 'the week before' },
  MONTHLY: { label: 'On the 1st of the month', detail: 'the month before' },
};
const reportName = (kind: ReportKind) => REPORTS.find((r) => r.kind === kind)?.label ?? kind;

/** Reports emailed to staff on a schedule. */
export const ReportSchedules: React.FC<{ orgId: string; libraryId: string }> = ({ orgId, libraryId }) => {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ['reportSchedules', orgId, libraryId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.reportSchedules.list(orgId, libraryId)),
  });
  const [adding, setAdding] = useState(false);
  const act = useMutation({
    mutationFn: (work: () => Promise<string>) => work(),
    onSuccess: (done) => showToast(done, 'success'),
    onError: (err: Error) => showToast(err.message || "That didn't work. Try again.", 'error'),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const row = (s: ReportScheduleDto, emailConfigured: boolean) => (
    <div key={s.scheduleId} className="event-row">
      <div style={{ flex: '1 1 280px', overflowWrap: 'anywhere' }}>
        <strong>{reportName(s.kind)}</strong> {!s.active && <Pill>Paused</Pill>}
        <div className="care-note">
          {FREQUENCIES[s.frequency].label} to {s.recipients.map((r) => r.name).join(', ') || 'nobody still on the staff'}.
          {s.active && ` Next: ${formatDate(s.nextRunOn)}.`}
          {s.lastSentAt && ` Last sent ${formatDateTime(s.lastSentAt)}.`}
        </div>
        {s.lastError && <div style={{ color: 'var(--danger-text)', fontSize: '12px' }}>Last try failed: {s.lastError}</div>}
      </div>
      <Button
        size="sm"
        variant="secondary"
        disabled={act.isPending || !emailConfigured}
        aria-label={`Send now: ${reportName(s.kind)}`}
        onClick={() =>
          act.mutate(async () => {
            const { sentTo } = await api.reportSchedules.sendNow(orgId, libraryId, s.scheduleId);
            return `Sent to ${sentTo} ${sentTo === 1 ? 'person' : 'people'}.`;
          })
        }
      >
        Send now
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={act.isPending}
        onClick={() =>
          act.mutate(async () => {
            await api.reportSchedules.setActive(orgId, libraryId, s.scheduleId, !s.active);
            return s.active ? 'Paused.' : 'Turned back on.';
          })
        }
      >
        {s.active ? 'Pause' : 'Resume'}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={act.isPending}
        onClick={() => {
          if (!confirm(`Stop emailing the ${reportName(s.kind)} report?`)) return;
          act.mutate(async () => {
            await api.reportSchedules.remove(orgId, libraryId, s.scheduleId);
            return 'Scheduled report removed.';
          });
        }}
      >
        Remove
      </Button>
    </div>
  );

  return (
    <Card style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CalendarClock size={16} /> Scheduled reports
          </h3>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Emailed as a spreadsheet, from 9 in the morning. Only this library's staff can get them.
          </p>
        </div>
        {!adding && (
          <Button size="sm" variant="secondary" iconLeft={<Plus size={14} />} disabled={!query.data} onClick={() => setAdding(true)}>
            Schedule a report
          </Button>
        )}
      </div>
      <SectionStatus query={query} loadingMessage="Loading scheduled reports...">
        {({ items, staff, emailConfigured }) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {!emailConfigured && (
              <NoticeBox variant="warn" title="Email isn't set up yet" role="note">
                Nothing is sent until whoever runs this server adds its mail settings.
              </NoticeBox>
            )}
            {adding && (
              <ScheduleForm
                orgId={orgId}
                libraryId={libraryId}
                staff={staff}
                onClose={() => setAdding(false)}
                onSaved={() => {
                  setAdding(false);
                  showToast('Report scheduled.', 'success');
                  void queryClient.invalidateQueries({ queryKey });
                }}
              />
            )}
            {items.length === 0 && !adding && (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>No reports are scheduled.</p>
            )}
            {items.map((s) => row(s, emailConfigured))}
          </div>
        )}
      </SectionStatus>
    </Card>
  );
};

const ScheduleForm: React.FC<{
  orgId: string;
  libraryId: string;
  staff: ReportRecipientDto[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ orgId, libraryId, staff, onClose, onSaved }) => {
  const [kind, setKind] = useState<ReportKind>('loans');
  const [frequency, setFrequency] = useState<ReportFrequency>('WEEKLY');
  const [chosen, setChosen] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () => api.reportSchedules.create(orgId, libraryId, { kind, frequency, recipientUserIds: chosen }),
    onSuccess: onSaved,
  });
  const dated = REPORTS.find((r) => r.kind === kind)?.dated;

  return (
    <form
      className="event-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '12px' }}>
        <FormField label="Report" htmlFor="schedule-kind">
          <Select
            id="schedule-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as ReportKind)}
            options={REPORTS.map((r) => ({ value: r.kind, label: r.label }))}
          />
        </FormField>
        <FormField
          label="How often"
          hint={dated ? `Covers ${FREQUENCIES[frequency].detail}` : 'Shows how things stand when it is sent'}
          htmlFor="schedule-frequency"
        >
          <Select
            id="schedule-frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as ReportFrequency)}
            options={Object.entries(FREQUENCIES).map(([value, { label }]) => ({ value, label }))}
          />
        </FormField>
      </div>
      <fieldset className="plain-fieldset" style={{ gap: '8px' }}>
        <legend style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Send to</legend>
        {staff.map((person) => (
          <label key={person.userId} className="check-row" style={{ overflowWrap: 'anywhere' }}>
            <input
              type="checkbox"
              checked={chosen.includes(person.userId)}
              onChange={(e) =>
                setChosen((prev) => (e.target.checked ? [...prev, person.userId] : prev.filter((id) => id !== person.userId)))
              }
            />
            <span>
              {person.name} <span className="care-note">{person.email}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {save.isError && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
          {(save.error as Error).message}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
        <Button type="button" variant="secondary" onClick={onClose}>
          Go back
        </Button>
        <Button type="submit" variant="primary" disabled={save.isPending || chosen.length === 0}>
          {save.isPending ? 'Saving...' : 'Schedule report'}
        </Button>
      </div>
    </form>
  );
};
