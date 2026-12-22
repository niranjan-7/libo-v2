import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FoundItemDto, SaveFoundItemRequest, StaffFoundItemDto } from '@library/contracts';
import { Plus } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDate, localDay } from '../../lib/dates';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { useLibraryModel } from '../shell/useLibraryModel';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Textarea, TextInput } from '../ui/Input';
import { PageHead } from '../ui/PageHead';
import { Pill } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const found = (i: { foundWhere: string; foundOn: string }) =>
  [i.foundWhere, `found ${formatDate(`${i.foundOn}T12:00:00Z`, 'UTC')}`].filter(Boolean).join(' · ');

const useKey = () => {
  const { orgId, libraryId } = useDeskIds();
  return ['found-items', orgId, libraryId];
};

export const LostFoundScreen: React.FC = () => (useLibraryModel().effectiveRole === 'READER' ? <ReaderView /> : <StaffView />);

const ReaderView: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const key = useKey();
  const [claiming, setClaiming] = useState<FoundItemDto | null>(null);
  const query = useQuery({
    queryKey: [...key, 'mine'],
    queryFn: ({ signal }) => withSignal(signal, () => api.foundItems.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const withdraw = useMutation({
    mutationFn: (itemId: string) => api.foundItems.withdraw(orgId!, libraryId!, itemId),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  return (
    <div>
      <PageHead title="Lost and Found" about="Things found in the library. Is one of them yours? Claim it, then collect it at the desk." />
      <SectionStatus query={query} loadingMessage="Loading found items...">
        {(items) =>
          items.length === 0 ? (
            <EmptyState title="Nothing waiting" description="Nobody has handed anything in lately. If you lost something, ask at the desk too." />
          ) : (
            <ul className="card plain-list">
              {items.map((i) => (
                <li key={i.itemId}>
                  <div>
                    <strong>{i.description}</strong>
                    <p>
                      <small>{found(i)}</small>
                    </p>
                    {i.myClaim === 'OPEN' && <small>You claimed this. The library is checking.</small>}
                    {i.myClaim === 'DECLINED' && <small>The library couldn't match your claim. Ask at the desk if you think it's yours.</small>}
                  </div>
                  {!i.myClaim ? (
                    <Button size="sm" aria-label={`This is mine: ${i.description}`} onClick={() => setClaiming(i)}>
                      This is mine
                    </Button>
                  ) : i.myClaim === 'OPEN' ? (
                    <Button size="sm" variant="ghost" disabled={withdraw.isPending} onClick={() => withdraw.mutate(i.itemId)}>
                      Not mine after all
                    </Button>
                  ) : (
                    <Pill variant={i.myClaim === 'ACCEPTED' ? 'green' : 'neutral'}>{i.myClaim === 'ACCEPTED' ? 'Returned to you' : 'Not matched'}</Pill>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {claiming && (
        <PromptDialog
          title={`Claim "${claiming.description}"`}
          description="Only library staff see what you write."
          label="Something only the owner would know"
          hint="For example what is inside, a mark on it, or where you left it"
          multiline
          maxLength={1000}
          confirmLabel="Send claim"
          onConfirm={async (message) => {
            await api.foundItems.claim(orgId!, libraryId!, claiming.itemId, message);
            showToast('Claim sent. The library will check it.', 'success');
            void refresh();
          }}
          onClose={() => setClaiming(null)}
        />
      )}
    </div>
  );
};

interface Asking {
  title: string;
  description: string;
  confirmLabel: string;
  run: () => Promise<unknown>;
}

const StaffView: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const key = useKey();
  const [editing, setEditing] = useState<StaffFoundItemDto | 'new' | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const query = useQuery({
    queryKey: [...key, 'all'],
    queryFn: ({ signal }) => withSignal(signal, () => api.foundItems.all(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const giveTo = (i: StaffFoundItemDto, claim: StaffFoundItemDto['claims'][number] | null) =>
    setAsking({
      title: claim ? `Returned to ${claim.name}?` : 'Returned to its owner?',
      description: `"${i.description}" leaves the list.${i.claims.some((c) => c.status === 'OPEN' && c.userId !== claim?.userId) ? ' Other claims are declined.' : ''}`,
      confirmLabel: 'Mark as returned',
      run: () => api.foundItems.markReturned(orgId!, libraryId!, i.itemId, claim?.userId ?? null),
    });

  return (
    <div>
      <PageHead title="Lost and Found" about="Log what is handed in. Readers can browse it and claim what is theirs.">
        <Button variant="primary" iconLeft={<Plus size={14} />} onClick={() => setEditing('new')}>
          Log an item
        </Button>
      </PageHead>
      <SectionStatus query={query} loadingMessage="Loading found items...">
        {(items) =>
          items.length === 0 ? (
            <EmptyState title="Nothing logged" description="Items you log are listed here until someone collects them." />
          ) : (
            <ul className="card plain-list">
              {items.map((i) => (
                <li key={i.itemId}>
                  <div>
                    <strong>{i.description}</strong>{' '}
                    {i.status !== 'FOUND' && <Pill variant={i.status === 'RETURNED' ? 'green' : 'neutral'}>{i.status === 'RETURNED' ? 'Returned' : 'Given or thrown away'}</Pill>}
                    <p>
                      <small>{found(i)}</small>
                    </p>
                    {i.privateNote && <p>For staff: {i.privateNote}</p>}
                    {i.claims
                      .filter((c) => c.status !== 'DECLINED')
                      .map((c) => (
                        <div key={c.userId} className="found-claim">
                          <p>
                            <strong>{c.name}</strong> {c.status === 'OPEN' ? 'says it is theirs' : 'collected it'}: {c.message}
                          </p>
                          {c.status === 'OPEN' && (
                            <div className="row-actions">
                              <Button size="sm" onClick={() => giveTo(i, c)}>
                                Returned to {c.name.split(' ')[0]}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setAsking({
                                    title: `Decline ${c.name}'s claim?`,
                                    description: 'They are told the library couldn\'t match it, and the item stays listed.',
                                    confirmLabel: 'Decline',
                                    run: () => api.foundItems.decline(orgId!, libraryId!, i.itemId, c.userId),
                                  })
                                }
                              >
                                Decline
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                  {i.status === 'FOUND' && (
                    <div className="row-actions">
                      <Button size="sm" onClick={() => giveTo(i, null)}>
                        Returned
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>
                        Edit
                      </Button>
                      {!i.claims.some((c) => c.status === 'OPEN') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setAsking({
                              title: 'Nobody came for it?',
                              description: `"${i.description}" leaves the list as given or thrown away.`,
                              confirmLabel: 'Take off the list',
                              run: () => api.foundItems.dispose(orgId!, libraryId!, i.itemId),
                            })
                          }
                        >
                          Not collected
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {editing && (
        <ItemDialog
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
      {asking && (
        <ConfirmDialog
          {...asking}
          onConfirm={async () => {
            await asking.run();
            setAsking(null);
            void refresh();
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
};

const ItemDialog: React.FC<{ item: StaffFoundItemDto | null; onClose: () => void; onSaved: () => void }> = ({ item, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const today = localDay(new Date());
  const [form, setForm] = useState<SaveFoundItemRequest>({
    description: item?.description ?? '',
    foundWhere: item?.foundWhere ?? '',
    foundOn: item?.foundOn ?? today,
    privateNote: item?.privateNote ?? '',
  });
  const set = (change: Partial<SaveFoundItemRequest>) => setForm({ ...form, ...change });
  const save = useMutation({
    mutationFn: async () => {
      await (item ? api.foundItems.update(orgId!, libraryId!, item.itemId, form) : api.foundItems.add(orgId!, libraryId!, form));
    },
    onSuccess: onSaved,
  });
  return (
    <Dialog isOpen onClose={onClose} title={item ? 'Edit found item' : 'Log a found item'}>
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormField label="What is it?" required hint="Readers see this. Keep it general, such as “black umbrella”." htmlFor="found-what">
          <TextInput id="found-what" required maxLength={300} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </FormField>
        <FormField label="Details for staff" hint="What only the owner would know. Readers don't see this." htmlFor="found-note">
          <Textarea id="found-note" rows={2} maxLength={1000} value={form.privateNote} onChange={(e) => set({ privateNote: e.target.value })} />
        </FormField>
        <div className="two-fields">
          <FormField label="Where" htmlFor="found-where">
            <TextInput id="found-where" maxLength={150} placeholder="Reading room" value={form.foundWhere} onChange={(e) => set({ foundWhere: e.target.value })} />
          </FormField>
          <FormField label="When" required htmlFor="found-on">
            <TextInput id="found-on" type="date" required max={today} value={form.foundOn} onChange={(e) => set({ foundOn: e.target.value })} />
          </FormField>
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
            {save.isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
