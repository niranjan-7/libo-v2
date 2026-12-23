import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DeskOptionsDto, ReceiptPaper, ReceiptPrinting } from '@library/contracts';
import { ReceiptText } from 'lucide-react';
import { deskOptionsApi } from '../../api/insight';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { FormField, Select, TextInput } from '../ui/Input';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { deskOptionsKey, useDeskOptions } from './useDeskOptions';

/** In the settings: receipts, and showing new people around. */
export const DeskOptionsCard: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { data } = useDeskOptions();
  const [form, setForm] = useState<DeskOptionsDto | null>(null);
  useEffect(() => {
    if (data) setForm((f) => f ?? data);
  }, [data]);
  const save = useMutation({
    mutationFn: () => deskOptionsApi.save(orgId!, libraryId!, form!),
    onSuccess: (saved) => {
      queryClient.setQueryData(deskOptionsKey(orgId, libraryId), saved);
      setForm(saved);
      showToast('Saved.', 'success');
    },
  });
  if (!form) return null;
  const set = (change: Partial<DeskOptionsDto>) => setForm({ ...form, ...change });
  return (
    <section className="card" aria-label="Receipts and welcome tour">
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="card-title-row">
          <ReceiptText size={18} aria-hidden="true" />
          <div>
            <h2>Receipts and welcome tour</h2>
            <small>For checkouts, returns and paid fines</small>
          </div>
        </div>
        <div className="two-fields">
          <FormField label="Print a receipt" htmlFor="receipts-when">
            <Select
              id="receipts-when"
              value={form.receipts}
              onChange={(e) => set({ receipts: e.target.value as ReceiptPrinting })}
              options={[
                { value: 'NEVER', label: 'Never' },
                { value: 'ASK', label: 'Ask each time' },
                { value: 'AUTO', label: 'Always' },
              ]}
            />
          </FormField>
          {form.receipts !== 'NEVER' && (
            <FormField label="Paper" htmlFor="receipts-paper">
              <Select
                id="receipts-paper"
                value={form.paper}
                onChange={(e) => set({ paper: e.target.value as ReceiptPaper })}
                options={[
                  { value: 'THERMAL_80', label: '80 mm roll' },
                  { value: 'A4', label: 'A4' },
                ]}
              />
            </FormField>
          )}
        </div>
        {form.receipts !== 'NEVER' && (
          <>
            <FormField label="Text at the bottom" htmlFor="receipts-footer">
              <TextInput id="receipts-footer" maxLength={300} placeholder="Open Monday to Saturday, 9 to 6" value={form.footer} onChange={(e) => set({ footer: e.target.value })} />
            </FormField>
            <Switch label="Logo on the receipt" checked={form.showLogo} onChange={(showLogo) => set({ showLogo })} />
          </>
        )}
        <Switch label="Welcome tour" description="Shows new staff and readers around the first time they open this library." checked={form.tour} onChange={(tour) => set({ tour })} />
        {save.isError && (
          <p role="alert" className="form-problem">
            {(save.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save receipts and tour'}
          </Button>
        </div>
      </form>
    </section>
  );
};
