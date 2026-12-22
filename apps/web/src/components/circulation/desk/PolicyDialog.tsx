import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CirculationPolicyDto } from '@library/contracts';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, TextInput } from '../../ui/Input';
import { Switch } from '../../ui/Switch';
import { useToast } from '../../ui/Toast';
import { useDeskIds, useRefreshDesk } from './queries';

const DEFAULT_POLICY: CirculationPolicyDto = {
  loanPeriodDays: 21,
  maxExtensions: 2,
  blockRenewalWhenWaiting: true,
  renewalFineLimit: 100,
  maxActiveLoans: 5,
  maxPendingReservations: 3,
  pickupWindowHours: 72,
  currencyCode: 'INR',
  dailyOverdueFineRate: 10,
  loanHistoryYears: 2,
  damageFee: 100,
};

const row: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' };

export const PolicyDialog: React.FC<{ isOpen: boolean; policy?: CirculationPolicyDto; onClose: () => void }> = ({
  isOpen,
  policy,
  onClose,
}) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [form, setForm] = useState<CirculationPolicyDto>(policy ?? DEFAULT_POLICY);

  useEffect(() => {
    if (isOpen) setForm(policy ?? DEFAULT_POLICY);
  }, [isOpen, policy]);

  const save = useMutation({
    mutationFn: () => api.circulation.updatePolicy(orgId!, libraryId!, form),
    onSuccess: () => {
      showToast('Circulation policy updated successfully', 'success');
      onClose();
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to update policy', 'error'),
  });

  const num = (key: keyof CirculationPolicyDto, fallback: number, parse = parseInt) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [key]: parse(e.target.value, 10) || fallback });

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Branch Circulation Policy"
      description="Configure lending periods, hold expiration window, fine rates, and currency for this branch."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '16px' }}
      >
        <div style={row}>
          <FormField label="Standard Loan Period (Days)" required>
            <TextInput type="number" min="1" max="90" value={String(form.loanPeriodDays)} onChange={num('loanPeriodDays', 21)} />
          </FormField>
          <FormField label="Renewals per Loan" required hint="Each gives a full loan period from that day">
            <TextInput type="number" min="0" max="10" value={String(form.maxExtensions)} onChange={num('maxExtensions', 0)} />
          </FormField>
        </div>
        <div style={row}>
          <FormField label={`No Renewal Above Unpaid Fines (${form.currencyCode})`} required>
            <TextInput
              type="number"
              min="0"
              value={String(form.renewalFineLimit)}
              onChange={(e) => setForm({ ...form, renewalFineLimit: parseFloat(e.target.value) || 0 })}
            />
          </FormField>
          <FormField label="Pickup Window (Hours)" required hint="Default 72 hours">
            <TextInput
              type="number"
              min="1"
              max="168"
              value={String(form.pickupWindowHours)}
              onChange={num('pickupWindowHours', 72)}
            />
          </FormField>
        </div>
        <div style={row}>
          <FormField label="Active Loans Limit" required>
            <TextInput type="number" min="1" max="20" value={String(form.maxActiveLoans)} onChange={num('maxActiveLoans', 5)} />
          </FormField>
          <FormField label="Pending Reservations Limit" required>
            <TextInput
              type="number"
              min="1"
              max="10"
              value={String(form.maxPendingReservations)}
              onChange={num('maxPendingReservations', 3)}
            />
          </FormField>
        </div>
        <div style={row}>
          <FormField label="Currency Code" required>
            <TextInput
              value={form.currencyCode}
              onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })}
            />
          </FormField>
          <FormField label="Daily Overdue Fine Rate" required>
            <TextInput
              type="number"
              step="0.5"
              min="0"
              value={String(form.dailyOverdueFineRate)}
              onChange={(e) => setForm({ ...form, dailyOverdueFineRate: parseFloat(e.target.value) || 0 })}
            />
          </FormField>
        </div>
        <FormField
          label="Forget Who Borrowed After (Years)"
          required
          htmlFor="policy-history-years"
          hint="Counted from the return. Loans with unpaid fines, and readers who keep their history, are left alone."
        >
          <TextInput
            id="policy-history-years"
            type="number"
            min="1"
            max="10"
            value={String(form.loanHistoryYears)}
            onChange={num('loanHistoryYears', 2)}
          />
        </FormField>
        <FormField
          label={`Damage Fee (${form.currencyCode})`}
          htmlFor="policy-damage-fee"
          hint="Staff can charge it in one click when a book comes back worse. 0 turns this off."
        >
          <TextInput
            id="policy-damage-fee"
            type="number"
            min="0"
            step="0.01"
            value={String(form.damageFee)}
            onChange={(e) => setForm({ ...form, damageFee: parseFloat(e.target.value) || 0 })}
          />
        </FormField>
        <Switch
          label="Block renewals while another reader is waiting"
          description="Applies to readers. Staff can renew any loan at the desk."
          checked={form.blockRenewalWhenWaiting}
          onChange={(on) => setForm({ ...form, blockRenewalWhenWaiting: on })}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save Branch Policy'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
