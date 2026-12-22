import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SaveShiftRequest, ShiftDto, ShiftSignupStatus, VolunteerHoursDto } from '@library/contracts';
import { Plus } from 'lucide-react';
import { withSignal } from '../../api/client';
import { shiftsApi } from '../../api/engagement';
import { formatDate, formatDay, formatTime, localDay } from '../../lib/dates';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { useDeskIds } from '../circulation/desk/queries';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const EMPTY: SaveShiftRequest = { title: '', notes: '', date: '', startTime: '', endTime: '', places: 1 };
const MINE: Record<ShiftSignupStatus, React.ReactNode> = {
  ASKED: <Pill variant="yellow">Waiting for an answer</Pill>,
  APPROVED: <Pill variant="green">You're on</Pill>,
  DECLINED: <Pill>Not needed this time</Pill>,
};

/** Volunteer shifts: readers offer to help, staff say yes and confirm who came. */
export const ShiftsPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { user } = useAuth();
  const isStaff = useCan()();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SaveShiftRequest | null>(null);
  const [cancelling, setCancelling] = useState<ShiftDto | null>(null);
  const [certificate, setCertificate] = useState<VolunteerHoursDto | null>(null);
  const key = ['shifts', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const enabled = !!orgId && !!libraryId;
  const query = useQuery({ queryKey: [...key, 'list'], queryFn: ({ signal }) => withSignal(signal, () => shiftsApi.list(orgId!, libraryId!)), enabled });
  const volunteers = useQuery({
    queryKey: [...key, 'volunteers'],
    queryFn: ({ signal }) => withSignal(signal, () => shiftsApi.volunteers(orgId!, libraryId!)),
    enabled: enabled && isStaff,
  });
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; done?: string }) => run(),
    onSuccess: (_, { done }) => done && showToast(done, 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  const answer = (shift: ShiftDto, userId: string, body: Parameters<typeof shiftsApi.answer>[4]) => act.mutate({ run: () => shiftsApi.answer(orgId!, libraryId!, shift.shiftId, userId, body) });

  return (
    <div className="stack-form">
      <div className="card-title-row">
        <div>
          <p className="home-empty">{isStaff ? 'Ask volunteers for help, and confirm who came. That makes their hours.' : 'Lend a hand at the library. Offer to take a shift, and staff will answer.'}</p>
        </div>
        {isStaff && (
          <Button size="sm" variant="primary" iconLeft={<Plus size={14} />} onClick={() => setForm(EMPTY)}>
            Add a shift
          </Button>
        )}
      </div>
      <SectionStatus query={query} loadingMessage="Loading shifts...">
        {({ shifts, myHours }) => (
          <div className="stack-form">
            {myHours && (
              <div className="card event-row">
                <span style={{ flex: '1 1 220px' }}>
                  You have helped for <strong>{myHours.hours} hours</strong> in {myHours.shifts} {myHours.shifts === 1 ? 'shift' : 'shifts'}. Thank you!
                </span>
                <Button size="sm" onClick={() => setCertificate(myHours)}>
                  My certificate
                </Button>
              </div>
            )}
            {shifts.length === 0 ? (
              <EmptyState title="No shifts planned" description="New ones appear here." />
            ) : (
              <ul className="card plain-list">
                {shifts.map((s) => {
                  const begun = new Date(s.startsAt).getTime() <= Date.now();
                  const about = `${s.title}, ${formatDay(s.startsAt)}`;
                  return (
                    <li key={s.shiftId}>
                      <div>
                        <strong>{s.title}</strong> {s.cancelled ? <Pill variant="red">Cancelled</Pill> : s.mine && MINE[s.mine]}
                        <p>
                          {formatDay(s.startsAt)}, {formatTime(s.startsAt)} to {formatTime(s.endsAt)}
                        </p>
                        {s.notes && <p>{s.notes}</p>}
                        <small>
                          {s.approved} of {s.places} {s.places === 1 ? 'person' : 'people'} found
                        </small>
                        {s.people?.map((p) => (
                          <div key={p.userId} className="shift-person">
                            <span>{p.name}</span>
                            {p.status === 'DECLINED' && <Pill>Declined</Pill>}
                            {p.attended !== null && <Pill variant={p.attended ? 'green' : 'neutral'}>{p.attended ? 'Came' : "Didn't come"}</Pill>}
                            {!begun && p.status !== 'APPROVED' && (
                              <Button size="sm" disabled={act.isPending} aria-label={`Say yes to ${p.name} for ${about}`} onClick={() => answer(s, p.userId, { status: 'APPROVED' })}>
                                Yes
                              </Button>
                            )}
                            {!begun && p.status !== 'DECLINED' && (
                              <Button size="sm" variant="ghost" disabled={act.isPending} aria-label={`Say no to ${p.name} for ${about}`} onClick={() => answer(s, p.userId, { status: 'DECLINED' })}>
                                No
                              </Button>
                            )}
                            {begun && p.status === 'APPROVED' && p.userId !== user?.userId && (
                              <Button size="sm" disabled={act.isPending} aria-label={`${p.name} ${p.attended ? "didn't come" : 'came'} to ${about}`} onClick={() => answer(s, p.userId, { attended: !p.attended })}>
                                {p.attended ? "Didn't come" : 'Came'}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="row-actions">
                        {!s.cancelled && !begun && !s.mine && s.approved < s.places && (
                          <Button
                            size="sm"
                            variant={isStaff ? 'secondary' : 'primary'}
                            disabled={act.isPending}
                            aria-label={`I can help: ${about}`}
                            onClick={() => act.mutate({ run: () => shiftsApi.ask(orgId!, libraryId!, s.shiftId), done: "Thank you! We'll let you know." })}
                          >
                            I can help
                          </Button>
                        )}
                        {!s.cancelled && !begun && (s.mine === 'ASKED' || s.mine === 'APPROVED') && (
                          <Button size="sm" variant="ghost" disabled={act.isPending} aria-label={`I can't come: ${about}`} onClick={() => act.mutate({ run: () => shiftsApi.withdraw(orgId!, libraryId!, s.shiftId) })}>
                            I can't come
                          </Button>
                        )}
                        {isStaff && !begun && (
                          <Button size="sm" variant="ghost" aria-label={`Cancel the shift: ${about}`} onClick={() => setCancelling(s)}>
                            Cancel shift
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </SectionStatus>
      {isStaff && !!volunteers.data?.length && (
        <section className="card" aria-label="Volunteers' hours">
          <h2 className="list-heading">Volunteers' hours</h2>
          <ul className="plain-list feed-list">
            {volunteers.data.map((v) => (
              <li key={v.userId}>
                <div>
                  <strong>{v.name}</strong> <small>{v.hours} hours in {v.shifts} {v.shifts === 1 ? 'shift' : 'shifts'}</small>
                </div>
                <Button size="sm" aria-label={`Certificate for ${v.name}`} onClick={() => setCertificate(v)}>
                  Certificate
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {form && (
        <ConfirmDialog
          title="Add a shift"
          confirmLabel="Add it"
          onConfirm={async () => {
            await shiftsApi.create(orgId!, libraryId!, form);
            setForm(null);
            void refresh();
          }}
          onClose={() => setForm(null)}
        >
          <FormField label="What is it?" required htmlFor="shift-title">
            <TextInput id="shift-title" required maxLength={150} placeholder="Help at the desk" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </FormField>
          <div className="two-fields">
            <FormField label="Date" required htmlFor="shift-date">
              <TextInput id="shift-date" type="date" required min={localDay(new Date())} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </FormField>
            <FormField label="Starts" required htmlFor="shift-start">
              <TextInput id="shift-start" type="time" required value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
            </FormField>
            <FormField label="Ends" required htmlFor="shift-end">
              <TextInput id="shift-end" type="time" required value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </FormField>
            <FormField label="People needed" required htmlFor="shift-places">
              <TextInput id="shift-places" type="number" required min={1} max={100} value={form.places || ''} onChange={(e) => setForm({ ...form, places: Number(e.target.value) })} />
            </FormField>
          </div>
          <FormField label="Good to know" htmlFor="shift-notes">
            <TextInput id="shift-notes" maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </FormField>
        </ConfirmDialog>
      )}
      {cancelling && (
        <ConfirmDialog
          danger
          title="Cancel this shift?"
          description={`"${cancelling.title}" on ${formatDay(cancelling.startsAt)}. Everyone who offered is told.`}
          confirmLabel="Cancel the shift"
          onConfirm={async () => {
            await shiftsApi.cancel(orgId!, libraryId!, cancelling.shiftId);
            setCancelling(null);
            void refresh();
          }}
          onClose={() => setCancelling(null)}
        />
      )}
      {certificate && <CertificateDialog of={certificate} onClose={() => setCertificate(null)} />}
    </div>
  );
};

const CertificateDialog: React.FC<{ of: VolunteerHoursDto; onClose: () => void }> = ({ of, onClose }) => {
  const { currentLibrary } = useAuth();
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title="Certificate"
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => window.print()}>
            Print
          </Button>
        </>
      }
    >
      <div className="certificate">
        <p>{currentLibrary?.name}</p>
        <h2>Certificate of volunteering</h2>
        <p>This is to certify that</p>
        <strong>{of.name}</strong>
        <p>
          gave {of.hours} hours of help in {of.shifts} {of.shifts === 1 ? 'shift' : 'shifts'}, between {formatDate(of.from)} and {formatDate(of.to)}. Thank you.
        </p>
        <div className="certificate-sign">
          <span>For the library</span>
          <span>{formatDate(new Date())}</span>
        </div>
      </div>
    </Dialog>
  );
};
