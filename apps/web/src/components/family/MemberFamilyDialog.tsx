import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { withSignal } from '../../api/client';
import { familyApi } from '../../api/community';
import { formatDate, localDay } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { linkFor } from '../members/memberRows';
import { CameraScanButton } from '../scanner/CameraScanner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';

/** For staff: whose card this is under, linking a child's card to a parent's, and a child's own sign-in. */
export const MemberFamilyDialog: React.FC<{ userId: string; name: string; onClose: () => void }> = ({ userId, name, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const key = ['members', orgId, libraryId, 'family', userId];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => withSignal(signal, () => familyApi.ofMember(orgId!, libraryId!, userId)) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const [form, setForm] = useState({ guardianCardNumber: '', dateOfBirth: '', consent: false });
  const [email, setEmail] = useState('');
  const [unlinking, setUnlinking] = useState(false);
  const link = useMutation({ mutationFn: () => familyApi.linkGuardian(orgId!, libraryId!, userId, form), onSuccess: refresh });
  const unlink = useMutation({
    mutationFn: () => familyApi.unlinkGuardian(orgId!, libraryId!, userId),
    onSuccess: () => {
      setUnlinking(false);
      return refresh();
    },
  });
  const signIn = useMutation({ mutationFn: () => familyApi.giveOwnSignIn(orgId!, libraryId!, userId, email.trim()), onSuccess: refresh });
  const problem = (link.error ?? unlink.error ?? signIn.error) as Error | null;

  return (
    <Dialog isOpen onClose={onClose} title={`${name}'s family`}>
      <SectionStatus query={query} loadingMessage="Loading...">
        {({ managed, guardian, children }) => (
          <div className="stack-form">
            {children.length > 0 && <p className="home-empty">Looks after the cards of {children.map((c) => c.name).join(', ')}.</p>}
            {guardian && (
              <div className="row-actions" style={{ alignItems: 'center' }}>
                <span>
                  <strong>{guardian.name}</strong> looks after this card until {formatDate(guardian.adultOn)}.
                </span>
                <Button size="sm" variant={unlinking ? 'danger' : 'ghost'} disabled={unlink.isPending} onClick={() => (unlinking ? unlink.mutate() : setUnlinking(true))}>
                  {unlinking ? 'Yes, remove the link' : 'Remove the link'}
                </Button>
              </div>
            )}
            {unlinking && managed && <p className="home-empty">Without a parent, only the desk can use this card until it gets its own sign-in or another parent.</p>}
            {!guardian && children.length === 0 && (
              <form
                className="stack-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  link.mutate();
                }}
              >
                <p className="home-empty">If {name} is under 18, their parent can look after this card. Both are told.</p>
                <FormField label="The parent's card number" required htmlFor="guardian-card">
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <TextInput
                      id="guardian-card"
                      required
                      maxLength={40}
                      autoComplete="off"
                      value={form.guardianCardNumber}
                      onChange={(e) => setForm({ ...form, guardianCardNumber: e.target.value })}
                    />
                    <CameraScanButton kind="card" label="Scan the parent's card" onScanned={(text) => setForm({ ...form, guardianCardNumber: text })} />
                  </div>
                </FormField>
                <FormField label={`${name}'s date of birth`} required hint="Only the day they turn 18 is kept" htmlFor="guardian-born">
                  <TextInput
                    id="guardian-born"
                    type="date"
                    required
                    max={localDay(new Date())}
                    value={form.dateOfBirth}
                    onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                  />
                </FormField>
                <label className="check-row">
                  <input type="checkbox" required checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
                  The parent or guardian is here and agrees on the child's behalf
                </label>
                <div className="dialog-actions">
                  <Button type="submit" variant="primary" disabled={link.isPending}>
                    {link.isPending ? 'Linking...' : 'Link the cards'}
                  </Button>
                </div>
              </form>
            )}
            {managed && (
              <form
                className="stack-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  signIn.mutate();
                }}
              >
                <FormField label="Give them their own sign-in" hint="Their email address. You get a link for them to choose a password." htmlFor="own-email">
                  <TextInput id="own-email" type="email" required maxLength={255} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
                </FormField>
                <div className="dialog-actions">
                  <Button type="submit" disabled={signIn.isPending}>
                    {signIn.isPending ? 'Making a link...' : 'Make a link'}
                  </Button>
                </div>
              </form>
            )}
            {signIn.data && (
              <FormField label="Give them this link" hint="It works for 30 days. Until they are 18, the parent keeps seeing the card." htmlFor="own-link">
                <input id="own-link" readOnly className="copy-line" value={linkFor({ status: 'added', token: signIn.data.token })} onFocus={(e) => e.target.select()} />
              </FormField>
            )}
            {problem && (
              <p role="alert" className="form-problem">
                {problem.message}
              </p>
            )}
          </div>
        )}
      </SectionStatus>
    </Dialog>
  );
};
