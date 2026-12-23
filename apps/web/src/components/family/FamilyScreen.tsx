import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AddChildRequest, ChildLimits, FamilyChildDto, FamilyDto, MAX_CHILDREN } from '@library/contracts';
import { Plus } from 'lucide-react';
import { withSignal } from '../../api/client';
import { familyApi } from '../../api/community';
import { formatDate, localDay } from '../../lib/dates';
import { offerReceipt } from '../../lib/receipts';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { cardQrDataUrl } from '../library-card/cardQr';
import { LibraryCardFace } from '../library-card/LibraryCardFace';
import { Tip } from '../preferences/Tip';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { PageHead } from '../ui/PageHead';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';

const money = (amount: number, currency: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
const limitsText = ({ maxLoans, childrenOnly }: ChildLimits) =>
  [maxLoans === null ? "the library's usual number of books" : `at most ${maxLoans} ${maxLoans === 1 ? 'book' : 'books'} at a time`, childrenOnly && "children's books only"]
    .filter(Boolean)
    .join(', ');

type Open = { kind: 'add' } | { kind: 'limits' | 'card' | 'newCard' | 'remove'; child: FamilyChildDto } | { kind: 'pay'; child: FamilyChildDto; fineId: string; amount: number };

/** A parent's view of their children's cards. */
export const FamilyScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState<Open | null>(null);
  const key = ['family', orgId, libraryId];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => familyApi.get(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const act = useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: (_, { done }) => showToast(done, 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  const confirmed = (run: () => Promise<unknown>, done: string) => async () => {
    await run();
    setOpen(null);
    showToast(done, 'success');
    void refresh();
  };
  const mayAdd = !!query.data?.allowed && query.data.children.filter((c) => !c.adult).length < MAX_CHILDREN;

  return (
    <div>
      <PageHead title="Family" about="Your children's library cards. See what they have out, renew for them, and set limits.">
        {mayAdd && (
          <Button variant="primary" iconLeft={<Plus size={14} />} onClick={() => setOpen({ kind: 'add' })}>
            Add a child
          </Button>
        )}
      </PageHead>
      <SectionStatus query={query} loadingMessage="Loading your family...">
        {({ allowed, guardianName, children, wallet }) =>
          !allowed ? (
            <EmptyState
              title={`${guardianName} looks after your card`}
              description="They can see your loans, holds and fines, renew books for you and set limits. If that's wrong, ask at the library."
            />
          ) : children.length === 0 ? (
            <><EmptyState
              title="No children's cards yet"
              description="A child gets a card of their own, without an email address. If your child already has a card, ask at the desk to link it to yours."
            />
<Tip>You can pay a child's fines from your own wallet, renew their books, and allow only books for children.</Tip></>
          ) : (
            <div className="stack-form">
              {children.map((child) => (
                <ChildCard
                  key={child.userId}
                  child={child}
                  wallet={wallet}
                  busy={act.isPending}
                  onOpen={setOpen}
                  onRenew={(loanId, title) =>
                    act.mutate({ run: () => familyApi.renew(orgId!, libraryId!, child.userId, loanId), done: `"${title}" is renewed.` })
                  }
                  onCancelHold={(holdId, title) =>
                    act.mutate({ run: () => familyApi.cancelHold(orgId!, libraryId!, child.userId, holdId), done: `The hold on "${title}" is cancelled.` })
                  }
                  onGetCard={() => act.mutate({ run: () => familyApi.newCard(orgId!, libraryId!, child.userId), done: `${child.name} has a card here now.` })}
                  onDownload={() => act.mutate({ run: () => familyApi.download(orgId!, libraryId!, child.userId), done: 'Downloaded.' })}
                />
              ))}
            </div>
          )
        }
      </SectionStatus>

      {open?.kind === 'add' && (
        <AddChildDialog
          onClose={() => setOpen(null)}
          onAdded={(name) => {
            setOpen(null);
            showToast(`${name} has a library card.`, 'success');
            void refresh();
          }}
        />
      )}
      {open?.kind === 'limits' && (
        <LimitsDialog
          child={open.child}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            void refresh();
          }}
        />
      )}
      {open?.kind === 'card' && <CardDialog child={open.child} onClose={() => setOpen(null)} />}
      {open?.kind === 'newCard' && (
        <ConfirmDialog
          title={`A new card for ${open.child.name}?`}
          description="The old card number stops working straight away."
          confirmLabel="Issue a new card"
          onConfirm={confirmed(() => familyApi.newCard(orgId!, libraryId!, open.child.userId), 'New card issued.')}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'pay' && (
        <ConfirmDialog
          title={`Pay ${money(open.amount, query.data!.wallet.currencyCode)} for ${open.child.name}?`}
          description={`It comes out of your own wallet, which holds ${money(query.data!.wallet.balance, query.data!.wallet.currencyCode)}.`}
          confirmLabel="Pay"
          onConfirm={confirmed(async () => {
            await familyApi.payFine(orgId!, libraryId!, open.child.userId, open.fineId);
            void queryClient.invalidateQueries({ queryKey: ['myCirculation', orgId, libraryId] });
            offerReceipt({
              title: 'Fines paid',
              group: 'fines',
              line: { text: money(open.amount, query.data!.wallet.currencyCode), detail: `For ${open.child.name}` },
            });
          }, 'Paid.')}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'remove' &&
        (open.child.ownSignIn || open.child.adult ? (
          <ConfirmDialog
            title={`Stop looking after ${open.child.name}'s card?`}
            description="The card stays theirs. You no longer see it here."
            confirmLabel="Stop"
            onConfirm={confirmed(() => familyApi.remove(orgId!, libraryId!, open.child.userId), 'Done.')}
            onClose={() => setOpen(null)}
          />
        ) : (
          <ConfirmDialog
            danger
            title={`Delete ${open.child.name}'s card?`}
            description="Their name, history and holds are deleted for good. Books have to be back and fines paid first."
            confirmLabel="Delete the card"
            onConfirm={confirmed(() => familyApi.remove(orgId!, libraryId!, open.child.userId), `${open.child.name}'s card is deleted.`)}
            onClose={() => setOpen(null)}
          />
        ))}
    </div>
  );
};

const ChildCard: React.FC<{
  child: FamilyChildDto;
  wallet: FamilyDto['wallet'];
  busy: boolean;
  onOpen: (open: Open) => void;
  onRenew: (loanId: string, title: string) => void;
  onCancelHold: (holdId: string, title: string) => void;
  onGetCard: () => void;
  onDownload: () => void;
}> = ({ child, wallet, busy, onOpen, onRenew, onCancelHold, onGetCard, onDownload }) => {
  const { libraryId } = useDeskIds();
  const { name } = child;
  if (child.adult) {
    return (
      <section className="card stack-form" aria-label={name}>
        <div className="card-title-row">
          <div>
            <h2>{name}</h2>
            <small>
              18 since {formatDate(child.adultOn)}, so you no longer see this card.
              {!child.ownSignIn && ' They can ask at the desk for a sign-in of their own.'}
            </small>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onOpen({ kind: 'remove', child })}>
            Remove from this page
          </Button>
        </div>
      </section>
    );
  }
  return (
    <section className="card stack-form" aria-label={name}>
      <div className="card-title-row">
        <div>
          <h2>{name}</h2>
          <small>
            {child.card ? `Card ${child.card.cardNumber} · ` : ''}
            {limitsText(child)}
          </small>
        </div>
        {child.ownSignIn && <Pill>Has their own sign-in</Pill>}
      </div>
      {!child.card ? (
        <div className="row-actions">
          <Button size="sm" disabled={busy} onClick={onGetCard}>
            Get a card at this library
          </Button>
        </div>
      ) : (
        <>
          <div className="row-actions">
            <Button size="sm" variant="primary" aria-label={`Show card: ${name}`} onClick={() => onOpen({ kind: 'card', child })}>
              Show card
            </Button>
            <Button size="sm" aria-label={`Limits for ${name}`} onClick={() => onOpen({ kind: 'limits', child })}>
              Limits
            </Button>
            <Button size="sm" variant="ghost" aria-label={`${name} lost the card`} onClick={() => onOpen({ kind: 'newCard', child })}>
              Lost the card?
            </Button>
          </div>
          {child.loans.length + child.holds.length + child.fines.length === 0 && (
            <p className="home-empty">
              Nothing out and nothing owed. Find a book in the <Link to={paths.librarySection(libraryId!, 'catalog')}>catalog</Link> to place a hold for {name}.
            </p>
          )}
          <ul className="plain-list feed-list">
            {child.loans.map((l) => (
              <li key={l.loanId}>
                <div>
                  <strong>{l.bookTitle}</strong> {l.isOverdue && <Pill variant="red">Overdue</Pill>}
                  <p>Due {formatDate(l.dueAt)}</p>
                </div>
                <Button size="sm" disabled={busy} aria-label={`Renew ${l.bookTitle} for ${name}`} onClick={() => onRenew(l.loanId, l.bookTitle)}>
                  Renew
                </Button>
              </li>
            ))}
            {child.holds.map((h) => (
              <li key={h.reservationId}>
                <div>
                  <strong>{h.bookTitle}</strong>{' '}
                  {h.status === 'READY_FOR_PICKUP' ? <Pill variant="green">Ready to collect</Pill> : <Pill>{h.status === 'ALLOCATED' ? 'Being set aside' : 'On the waitlist'}</Pill>}
                  {h.pickupDeadlineAt && <p>Collect by {formatDate(h.pickupDeadlineAt)}</p>}
                </div>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={`Cancel hold: ${h.bookTitle} for ${name}`} onClick={() => onCancelHold(h.reservationId, h.bookTitle)}>
                  Cancel hold
                </Button>
              </li>
            ))}
            {child.fines.map((f) => (
              <li key={f.fineId}>
                <div>
                  <strong>{money(f.outstandingAmount, wallet.currencyCode)} fine</strong>
                  {f.bookTitle && <p>{f.bookTitle}</p>}
                </div>
                <Button
                  size="sm"
                  aria-label={`Pay ${money(f.outstandingAmount, wallet.currencyCode)} for ${name}`}
                  onClick={() => onOpen({ kind: 'pay', child, fineId: f.fineId, amount: f.outstandingAmount })}
                >
                  Pay
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="row-actions">
        {!child.ownSignIn && (
          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Download their data: ${name}`} onClick={onDownload}>
            Download their data
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-label={`${child.ownSignIn ? 'Stop looking after' : 'Delete card'}: ${name}`} onClick={() => onOpen({ kind: 'remove', child })}>
          {child.ownSignIn ? 'Stop looking after' : 'Delete card'}
        </Button>
      </div>
    </section>
  );
};

const CardDialog: React.FC<{ child: FamilyChildDto; onClose: () => void }> = ({ child, onClose }) => {
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const cardNumber = child.card!.cardNumber;
  useEffect(() => {
    let current = true;
    cardQrDataUrl(cardNumber).then((src) => current && setQrSrc(src), () => undefined);
    return () => {
      current = false;
    };
  }, [cardNumber]);
  return (
    <Dialog isOpen onClose={onClose} title={`${child.name}'s card`} description="Show this at the desk or the kiosk, or print it for them.">
      <div className="stack-form">
        <LibraryCardFace card={child.card!} qrSrc={qrSrc} />
        <div className="dialog-actions">
          <Button onClick={() => window.print()}>Print</Button>
        </div>
      </div>
    </Dialog>
  );
};

const LimitFields: React.FC<{ value: ChildLimits; onChange: (value: ChildLimits) => void }> = ({ value, onChange }) => (
  <>
    <FormField label="Most books at a time" hint="Empty: the library's usual number, which is also the most" htmlFor="child-max">
      <TextInput
        id="child-max"
        type="number"
        min={0}
        max={100}
        value={value.maxLoans ?? ''}
        onChange={(e) => onChange({ ...value, maxLoans: e.target.value === '' ? null : Number(e.target.value) })}
      />
    </FormField>
    <label className="check-row">
      <input type="checkbox" checked={value.childrenOnly} onChange={(e) => onChange({ ...value, childrenOnly: e.target.checked })} />
      Only books for children
    </label>
  </>
);

const LimitsDialog: React.FC<{ child: FamilyChildDto; onClose: () => void; onSaved: () => void }> = ({ child, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [limits, setLimits] = useState<ChildLimits>({ maxLoans: child.maxLoans, childrenOnly: child.childrenOnly });
  return (
    <ConfirmDialog
      title={`Limits for ${child.name}`}
      description="They hold at the desk and the kiosk too. Books already out aren't affected."
      confirmLabel="Save"
      onConfirm={async () => {
        await familyApi.saveLimits(orgId!, libraryId!, child.userId, limits);
        onSaved();
      }}
      onClose={onClose}
    >
      <LimitFields value={limits} onChange={setLimits} />
    </ConfirmDialog>
  );
};

const AddChildDialog: React.FC<{ onClose: () => void; onAdded: (name: string) => void }> = ({ onClose, onAdded }) => {
  const { orgId, libraryId } = useDeskIds();
  const [form, setForm] = useState<AddChildRequest>({ name: '', dateOfBirth: '', consent: false, maxLoans: null, childrenOnly: true });
  const add = useMutation({ mutationFn: () => familyApi.add(orgId!, libraryId!, form), onSuccess: () => onAdded(form.name.trim()) });
  return (
    <Dialog isOpen onClose={onClose} title="Add a child" description="They get a library card of their own. Only you and the library staff can use the account behind it.">
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <div className="two-fields">
          <FormField label="Child's name" required htmlFor="child-name">
            <TextInput id="child-name" required minLength={2} maxLength={100} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </FormField>
          <FormField label="Date of birth" required hint="We keep only the day they turn 18" htmlFor="child-born">
            <TextInput
              id="child-born"
              type="date"
              required
              max={localDay(new Date())}
              value={form.dateOfBirth}
              onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
            />
          </FormField>
        </div>
        <LimitFields value={form} onChange={(limits) => setForm({ ...form, ...limits })} />
        <label className="check-row" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" required checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
          <span>
            I am this child's parent or legal guardian, and I agree on their behalf that the library keeps their name, their loans, holds and fines, and what they
            sign up for. <Link to={paths.privacy}>What we keep and why</Link>
          </span>
        </label>
        {add.isError && (
          <p role="alert" className="form-problem">
            {(add.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Go back
          </Button>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? 'Adding...' : 'Add child'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
