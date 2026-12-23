import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NoticeDto, NoticeKind, OrgRole, SaveNoticeRequest } from '@library/contracts';
import { Plus } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatDate, localDay } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { Tip } from '../preferences/Tip';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, Textarea, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { Switch } from '../ui/Switch';

const KINDS: Record<NoticeKind, string> = {
  GENERAL: 'General',
  CLOSURE: 'Closed',
  HOLIDAY: 'Holiday',
  NEW_ARRIVALS: 'New arrivals',
};
const day = (date: string) => formatDate(`${date}T12:00:00Z`, 'UTC');

/** Staff write notices that show above every page of the library between two dates. */
export const NoticesScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { currentRole } = useAuth();
  const isAdmin = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<NoticeDto | 'new' | null>(null);
  const [removing, setRemoving] = useState<NoticeDto | null>(null);
  const query = useQuery({
    queryKey: ['notices', orgId, libraryId, 'all'],
    queryFn: ({ signal }) => withSignal(signal, () => api.notices.all(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notices', orgId] });
  const today = localDay(new Date());

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Notices</h1>
          <p>Shown above every page of the library, from the first day to the last.</p>
        </div>
        <div className="head-actions">
          <Button variant="primary" iconLeft={<Plus size={14} />} onClick={() => setEditing('new')}>
            New notice
          </Button>
        </div>
      </div>
      <SectionStatus query={query} loadingMessage="Loading notices...">
        {(notices) =>
          notices.length === 0 ? (
            <><EmptyState title="No notices" description="Tell readers about a closed day, a holiday or new books." />
<Tip>A notice for a closed day can also go to everyone's messages. Closed days themselves are set under opening hours.</Tip></>
          ) : (
            <ul className="card plain-list">
              {notices.map((n) => {
                const state = n.endsOn < today ? 'Over' : n.startsOn > today ? 'Coming' : 'Showing now';
                return (
                  <li key={n.noticeId}>
                    <div>
                      <strong>{n.title}</strong> <Pill variant={state === 'Showing now' ? 'green' : 'neutral'}>{state}</Pill>
                      {n.body && <p>{n.body}</p>}
                      <small>
                        {[
                          KINDS[n.kind],
                          n.startsOn === n.endsOn ? day(n.startsOn) : `${day(n.startsOn)} to ${day(n.endsOn)}`,
                          n.wholeOrganization && 'every branch',
                          n.notifiedAt ? `members notified ${formatDate(n.notifiedAt)}` : n.notify && state === 'Coming' && 'notifies members on the first day',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </div>
                    {(isAdmin || !n.wholeOrganization) && (
                      <div className="row-actions">
                        <Button size="sm" onClick={() => setEditing(n)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(n)}>
                          Remove
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        }
      </SectionStatus>
      {editing && (
        <NoticeDialog
          notice={editing === 'new' ? null : editing}
          isAdmin={isAdmin}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
      {removing && (
        <RemoveNotice
          notice={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
};

const RemoveNotice: React.FC<{ notice: NoticeDto; onClose: () => void; onRemoved: () => void }> = ({ notice, onClose, onRemoved }) => {
  const { orgId, libraryId } = useDeskIds();
  return (
    <ConfirmDialog
      title="Remove this notice?"
      description={`"${notice.title}" disappears for everyone.`}
      confirmLabel="Remove"
      danger
      onConfirm={() => api.notices.remove(orgId!, libraryId!, notice.noticeId).then(onRemoved)}
      onClose={onClose}
    />
  );
};

const NoticeDialog: React.FC<{
  notice: NoticeDto | null;
  isAdmin: boolean;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}> = ({ notice, isAdmin, today, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [form, setForm] = useState<SaveNoticeRequest>(
    notice ?? { kind: 'GENERAL', title: '', body: '', startsOn: today, endsOn: today, wholeOrganization: false, notify: false },
  );
  const set = (change: Partial<SaveNoticeRequest>) => setForm({ ...form, ...change });
  const save = useMutation({
    mutationFn: () => {
      const { kind, title, body, startsOn, endsOn, wholeOrganization, notify } = form;
      const request = { kind, title, body, startsOn, endsOn, wholeOrganization, notify };
      return notice
        ? api.notices.update(orgId!, libraryId!, notice.noticeId, request)
        : api.notices.create(orgId!, libraryId!, request);
    },
    onSuccess: onSaved,
  });
  return (
    <Dialog isOpen onClose={onClose} title={notice ? 'Edit notice' : 'New notice'}>
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormField label="Kind" htmlFor="notice-kind">
          <Select
            id="notice-kind"
            value={form.kind}
            onChange={(e) => set({ kind: e.target.value as NoticeKind })}
            options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))}
          />
        </FormField>
        <FormField label="Title" required htmlFor="notice-title">
          <TextInput id="notice-title" required maxLength={150} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </FormField>
        <FormField label="More about it (optional)" htmlFor="notice-body">
          <Textarea id="notice-body" rows={3} maxLength={2000} value={form.body} onChange={(e) => set({ body: e.target.value })} />
        </FormField>
        <div className="two-fields">
          <FormField label="First day" required htmlFor="notice-from">
            <TextInput
              id="notice-from"
              type="date"
              required
              value={form.startsOn}
              onChange={(e) => set({ startsOn: e.target.value, endsOn: form.endsOn < e.target.value ? e.target.value : form.endsOn })}
            />
          </FormField>
          <FormField label="Last day" required htmlFor="notice-to">
            <TextInput id="notice-to" type="date" required min={form.startsOn} value={form.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
          </FormField>
        </div>
        {isAdmin && (
          <Switch label="Show in every branch" checked={form.wholeOrganization} onChange={(on) => set({ wholeOrganization: on })} />
        )}
        {notice?.notifiedAt ? (
          <p className="home-empty">Members were already notified, so changing it won't notify them again.</p>
        ) : (
          <Switch
            label="Also notify members"
            description="In the app, once, on the first day. No emails."
            checked={form.notify}
            onChange={(on) => set({ notify: on })}
          />
        )}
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
            {save.isPending ? 'Saving...' : notice ? 'Save' : 'Post notice'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
