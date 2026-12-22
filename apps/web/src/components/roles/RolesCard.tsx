import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CustomRoleDto, STAFF_PERMISSIONS, StaffPermission } from '@library/contracts';
import { Plus, ShieldCheck, X } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';

const PERMISSIONS: Record<StaffPermission, [name: string, detail: string]> = {
  CHECK_IN: ['Take returns', 'See who has which book, and check books back in'],
  CHECKOUT: ['Lend books', 'Look up cards, check out, renew, and manage holds for readers'],
  CATALOG: ['Manage the catalog', 'Add books and copies, stocktakes, repairs, transfers and book suggestions'],
  FINES: ['Manage fines', 'See, charge and waive fines, except their own'],
  REPORTS: ['Run reports', "Download the library's reports, which include readers' names and loans"],
  MEMBERS: ['Manage members', 'Approve and import readers, set plans, read histories and staff notes'],
};

/** Branch settings: roles the library makes itself, such as a volunteer who only lends and takes returns. */
export const RolesCard: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const key = ['roles', orgId, libraryId];
  const [editing, setEditing] = useState<CustomRoleDto | 'new' | null>(null);
  const [removing, setRemoving] = useState<CustomRoleDto | null>(null);
  const [adding, setAdding] = useState<CustomRoleDto | null>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => api.roles.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const done = () => {
    setEditing(null);
    setRemoving(null);
    setAdding(null);
    void queryClient.invalidateQueries({ queryKey: key });
  };
  const takeAway = useMutation({
    mutationFn: (userId: string) => api.roles.assign(orgId!, libraryId!, userId, null),
    onSuccess: done,
    onError: (err: Error) => showToast(err.message, 'error'),
  });

  return (
    <Card style={{ padding: '24px' }}>
      <div className="stack-form">
        <div className="card-title-row">
          <ShieldCheck size={18} />
          <div>
            <h2>Custom Roles</h2>
            <small>Let a reader help with some of the work, such as a volunteer at the desk. Librarians and admins don't need one.</small>
          </div>
          <Button size="sm" iconLeft={<Plus size={14} />} onClick={() => setEditing('new')}>
            New role
          </Button>
        </div>
        <SectionStatus query={query} loadingMessage="Loading roles...">
          {(roles) =>
            roles.length === 0 ? (
              <p className="home-empty">No custom roles yet.</p>
            ) : (
              <ul className="plain-list">
                {roles.map((r) => (
                  <li key={r.roleId}>
                    <div>
                      <strong>{r.name}</strong>
                      <p>{r.permissions.map((p) => PERMISSIONS[p][0]).join(', ') || 'Nothing'}</p>
                      <div className="row-actions">
                        {r.members.map((m) => (
                          <span key={m.userId} className="pill">
                            {m.name}
                            <button
                              type="button"
                              className="pill-remove"
                              aria-label={`Take ${r.name} away from ${m.name}`}
                              disabled={takeAway.isPending}
                              onClick={() => takeAway.mutate(m.userId)}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                        <Button size="sm" variant="ghost" aria-label={`Add a person to ${r.name}`} onClick={() => setAdding(r)}>
                          Add a person
                        </Button>
                      </div>
                    </div>
                    <div className="row-actions">
                      <Button size="sm" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Remove ${r.name}`} onClick={() => setRemoving(r)}>
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </SectionStatus>
      </div>
      {editing && <RoleDialog role={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={done} />}
      {adding && <AddPersonDialog role={adding} onClose={() => setAdding(null)} onSaved={done} />}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          description={
            removing.members.length > 0
              ? `${removing.members.map((m) => m.name).join(', ')} will only be ${removing.members.length === 1 ? 'a reader' : 'readers'} again.`
              : 'Nobody has this role.'
          }
          confirmLabel="Remove role"
          danger
          onConfirm={() => api.roles.remove(orgId!, libraryId!, removing.roleId).then(done)}
          onClose={() => setRemoving(null)}
        />
      )}
    </Card>
  );
};

const Problem: React.FC<{ error: unknown }> = ({ error }) =>
  error ? (
    <p role="alert" className="form-problem">
      {(error as Error).message}
    </p>
  ) : null;

const RoleDialog: React.FC<{ role: CustomRoleDto | null; onClose: () => void; onSaved: () => void }> = ({ role, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [name, setName] = useState(role?.name ?? '');
  const [chosen, setChosen] = useState<StaffPermission[]>(role?.permissions ?? ['CHECK_IN', 'CHECKOUT']);
  const save = useMutation({
    mutationFn: async () => {
      const body = { name, permissions: chosen };
      await (role ? api.roles.update(orgId!, libraryId!, role.roleId, body) : api.roles.create(orgId!, libraryId!, body));
    },
    onSuccess: onSaved,
  });
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={role ? `Edit ${role.name}` : 'New role'}
      description={role?.members.length ? 'Changes apply at once to everyone who has it.' : undefined}
    >
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormField label="Name" required htmlFor="role-name">
          <TextInput id="role-name" required maxLength={60} placeholder="Volunteer" value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <fieldset className="plain-fieldset stack-form">
          <legend className="section-label">May</legend>
          {STAFF_PERMISSIONS.map((p) => (
            <label key={p} className="check-row">
              <input
                type="checkbox"
                checked={chosen.includes(p)}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, p] : chosen.filter((x) => x !== p))}
              />
              <span>
                <strong>{PERMISSIONS[p][0]}</strong>
                <br />
                <small>{PERMISSIONS[p][1]}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <Problem error={save.error} />
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending || !name.trim() || chosen.length === 0}>
            {save.isPending ? 'Saving...' : 'Save role'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

const AddPersonDialog: React.FC<{ role: CustomRoleDto; onClose: () => void; onSaved: () => void }> = ({ role, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [userId, setUserId] = useState('');
  const people = useQuery({
    queryKey: ['members', orgId],
    queryFn: ({ signal }) => withSignal(signal, () => api.organizations.getMembers(orgId!)),
    enabled: !!orgId,
  });
  const save = useMutation({ mutationFn: () => api.roles.assign(orgId!, libraryId!, userId, role.roleId), onSuccess: onSaved });
  return (
    <Dialog isOpen onClose={onClose} title={`Who is a ${role.name}?`} description="Someone who has another custom role here changes to this one.">
      <SectionStatus query={people} loadingMessage="Loading members...">
        {(all) => {
          const readers = all.filter((m) => m.role === 'READER' && m.status === 'ACTIVE' && !role.members.some((x) => x.userId === m.userId));
          return (
            <form
              className="stack-form"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <FormField label="Reader" htmlFor="role-person">
                <Select
                  id="role-person"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  options={[{ value: '', label: 'Choose a reader' }, ...readers.map((m) => ({ value: m.userId, label: `${m.displayName} (${m.email})` }))]}
                />
              </FormField>
              <Problem error={save.error} />
              <div className="dialog-actions">
                <Button type="button" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={save.isPending || !userId}>
                  {save.isPending ? 'Saving...' : 'Give this role'}
                </Button>
              </div>
            </form>
          );
        }}
      </SectionStatus>
    </Dialog>
  );
};
