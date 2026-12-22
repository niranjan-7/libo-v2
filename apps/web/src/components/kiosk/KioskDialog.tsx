import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MonitorSmartphone } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDateTime } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { clearSavedCards } from '../library-card/savedCards';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { useToast } from '../ui/Toast';
import { setKioskDevice } from './kioskDevice';

/** Turns this device into a self-checkout kiosk, and lists the ones already running. */
export const KioskDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ['kiosks', orgId, libraryId];
  const running = useQuery({
    queryKey,
    queryFn: ({ signal }) => withSignal(signal, () => api.kiosk.list(orgId!, libraryId!)),
  });
  const end = useMutation({
    mutationFn: (id: string) => api.kiosk.end(orgId!, libraryId!, id),
    onSuccess: () => showToast('Kiosk mode ended on that device.', 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const start = useMutation({
    mutationFn: () => api.kiosk.start(orgId!, libraryId!, pin),
    onSuccess: () => {
      clearSavedCards();
      setKioskDevice(true);
    },
  });
  const digits = (set: (v: string) => void) => (e: { target: { value: string } }) => set(e.target.value.replace(/\D/g, '').slice(0, 6));
  const mismatch = again.length >= pin.length && again !== pin;

  return (
    <Dialog
      isOpen
      onClose={onClose}
      icon={<MonitorSmartphone size={18} />}
      title="Self-checkout kiosk"
      description="Readers scan their card, then their books, on this device."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
      >
        <p style={{ margin: 0, fontSize: '14px' }}>
          You'll be signed out here, in every tab of this browser. Choose a PIN of 4 to 6 digits: staff need it to leave kiosk mode.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <FormField label="PIN" htmlFor="kiosk-pin">
            <TextInput id="kiosk-pin" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={digits(setPin)} />
          </FormField>
          <FormField label="PIN again" htmlFor="kiosk-pin-again" error={mismatch ? "The PINs don't match." : undefined}>
            <TextInput id="kiosk-pin-again" type="password" inputMode="numeric" autoComplete="off" value={again} onChange={digits(setAgain)} />
          </FormField>
        </div>
        {start.isError && (
          <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
            {(start.error as Error).message}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="submit" variant="primary" disabled={pin.length < 4 || pin !== again || start.isPending || start.isSuccess}>
            {start.isPending ? 'Starting...' : 'Start kiosk mode here'}
          </Button>
        </div>
      </form>
      {!!running.data?.length && (
        <div style={{ marginTop: '22px' }}>
          <h3 style={{ fontSize: '14px', margin: '0 0 10px' }}>Running now</h3>
          <ul className="care-history" style={{ margin: 0 }}>
            {running.data.map((k) => (
              <li key={k.kioskId} className="event-row">
                <span style={{ flex: 1 }}>
                  Started {formatDateTime(k.startedAt)}
                  {k.startedByName && ` by ${k.startedByName}`}
                  <span className="care-note">{k.lastUsedAt ? `Last used ${formatDateTime(k.lastUsedAt)}` : 'Not used yet'}</span>
                </span>
                <Button size="sm" variant="secondary" disabled={end.isPending} onClick={() => end.mutate(k.kioskId)}>
                  End
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
};
