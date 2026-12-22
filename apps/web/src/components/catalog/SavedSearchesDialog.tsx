import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SavedSearchDto } from '@library/contracts';
import { Trash2 } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

type Criteria = { keywords: string; author: string; genre: string };

export const describeSearch = (s: Pick<SavedSearchDto, 'keywords' | 'author' | 'genre'>): string =>
  [s.keywords && `"${s.keywords}"`, s.author && `by ${s.author}`, s.genre && `in ${s.genre}`].filter(Boolean).join(' ');

/** The reader's saved searches, and saving another, starting from what the catalog is filtered by. */
export const SavedSearchesDialog: React.FC<{
  orgId: string;
  libraryId: string;
  current: Criteria;
  onClose: () => void;
}> = ({ orgId, libraryId, current, onClose }) => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ['savedSearches', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.savedSearches.list(orgId, libraryId)),
  });

  const [form, setForm] = useState<Criteria>(current);
  const field = (name: keyof Criteria) => ({
    id: `saved-${name}`,
    value: form[name],
    maxLength: 100,
    onChange: (e: { target: { value: string } }) => setForm((prev) => ({ ...prev, [name]: e.target.value })),
  });
  const save = useMutation({
    mutationFn: () => api.savedSearches.create(orgId, libraryId, form),
    onSuccess: () => {
      setForm({ keywords: '', author: '', genre: '' });
      showToast('Search saved. You will hear about new books that match.', 'success');
      void refresh();
    },
  });

  const failed = (err: Error) => showToast(err.message || "That didn't work. Try again.", 'error');
  const setAlerts = useMutation({
    mutationFn: ({ searchId, on }: { searchId: string; on: boolean }) => api.savedSearches.setAlerts(orgId, libraryId, searchId, on),
    onError: failed,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (searchId: string) => api.savedSearches.remove(orgId, libraryId, searchId),
    onError: failed,
    onSettled: refresh,
  });

  return (
    <Dialog isOpen onClose={onClose} title="Saved searches" description="Get one message a day when new books match.">
      <SectionStatus query={query} loadingMessage="Loading saved searches...">
        {({ items, limit, genres }) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {items.length > 0 && (
              <ul aria-label="Your saved searches" className="care-history" style={{ margin: 0, gap: '14px' }}>
                {items.map((s) => (
                  <li key={s.searchId} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                      <button
                        type="button"
                        className="link-button"
                        style={{ textAlign: 'left' }}
                        onClick={() => {
                          onClose();
                          navigate(paths.catalogSearch(libraryId, s));
                        }}
                      >
                        {describeSearch(s)}
                      </button>
                    </div>
                    <Switch
                      label="Alerts"
                      aria-label={`Alerts for ${describeSearch(s)}`}
                      checked={s.alertsOn}
                      disabled={setAlerts.isPending}
                      onChange={(on) => setAlerts.mutate({ searchId: s.searchId, on })}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${describeSearch(s)}`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(s.searchId)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {items.length >= limit ? (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
                You have {limit} saved searches, the most you can keep. Remove one to add another.
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate();
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
              >
                <FormField label="Keywords" hint="Part of a title, author or ISBN" htmlFor="saved-keywords">
                  <TextInput {...field('keywords')} />
                </FormField>
                <FormField label="Author" htmlFor="saved-author">
                  <TextInput {...field('author')} />
                </FormField>
                <FormField label="Genre" htmlFor="saved-genre">
                  <Select
                    id="saved-genre"
                    value={form.genre}
                    onChange={(e) => setForm((prev) => ({ ...prev, genre: e.target.value }))}
                    options={[
                      { value: '', label: 'Any genre' },
                      ...[...new Set([...genres, ...(form.genre ? [form.genre] : [])])].map((g) => ({ value: g, label: g })),
                    ]}
                  />
                </FormField>
                {save.isError && (
                  <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
                    {(save.error as Error).message}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={save.isPending || !Object.values(form).some((value) => value.trim())}
                  >
                    {save.isPending ? 'Saving...' : 'Save search'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </SectionStatus>
    </Dialog>
  );
};
