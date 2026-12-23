import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookWorkDto, BranchCopiesDto } from '@library/contracts';
import { MapPin } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { discoveryApi } from '../../api/discovery';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { myCirculationKey } from '../circulation/useMyCirculation';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

type Edition = BranchCopiesDto['editions'][number];

/** On a book's page, for readers: other branches with a copy, to collect there or have sent here. */
export const BranchCopies: React.FC<{ book: BookWorkDto }> = ({ book }) => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()('CATALOG'); // they have OtherBranches, which can do more
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<{ branch: BranchCopiesDto; edition: Edition } | null>(null);
  const key = ['transfers', orgId, libraryId, 'branches', book.bookId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => discoveryApi.branches(orgId!, libraryId!, book.bookId)),
    enabled: !isStaff && !!orgId && !!libraryId,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ['book', orgId, libraryId] });
    void queryClient.invalidateQueries({ queryKey: ['myCirculation'] });
  };
  const collect = useMutation({
    mutationFn: ({ branch, edition }: { branch: BranchCopiesDto; edition: Edition }) =>
      api.circulation.createReservation(orgId!, branch.libraryId, { editionId: edition.editionId }),
    onSuccess: (_, { branch }) => {
      showToast(`Hold placed at ${branch.libraryName}. Follow it under My Loans there.`, 'success');
      void queryClient.invalidateQueries({ queryKey: myCirculationKey(orgId, branch.libraryId) });
    },
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  if (isStaff || !data?.length) return null;
  const hereNow = book.availableCopies > 0;

  return (
    <section className="card branch-copies" aria-label="At other branches">
      <h2>
        <MapPin size={16} aria-hidden="true" /> On the shelf at other branches
      </h2>
      <ul className="plain-list feed-list">
        {data.flatMap((branch) =>
          branch.editions.map((edition) => (
            <li key={`${branch.libraryId}-${edition.editionId}`}>
              <div>
                <strong>
                  {edition.available} at {branch.libraryName}
                </strong>
                {(book.editions?.length ?? 0) > 1 && <p>{edition.editionLabel}</p>}
              </div>
              <div className="row-actions">
                {branch.member && (
                  <Button size="sm" disabled={collect.isPending} aria-label={`Collect it there: ${branch.libraryName}, ${edition.editionLabel}`} onClick={() => collect.mutate({ branch, edition })}>
                    Collect it there
                  </Button>
                )}
                {!hereNow && (
                  <Button size="sm" aria-label={`Have it sent here from ${branch.libraryName}, ${edition.editionLabel}`} onClick={() => setAsking({ branch, edition })}>
                    Have it sent here
                  </Button>
                )}
              </div>
            </li>
          )),
        )}
      </ul>
      {hereNow && !data.some((b) => b.member) && <p className="home-empty">There is a copy here as well, so you can place a hold on that one below.</p>}
      {asking && (
        <ConfirmDialog
          title="Have it sent here?"
          description={`This places a hold for you here and asks ${asking.branch.libraryName} for its copy. We'll tell you when it's ready to collect.`}
          confirmLabel="Place the hold"
          onConfirm={async () => {
            const { hold, asked } = await discoveryApi.sendHere(orgId!, libraryId!, book.bookId, asking.branch.libraryId, asking.edition.editionId);
            showToast(
              asked
                ? `Hold placed. ${asking.branch.libraryName} is asked to send its copy.`
                : hold.status === 'WAITLISTED'
                  ? "Hold placed. The other copy has just gone, so you're on the waitlist here."
                  : 'Hold placed. A copy here is being set aside.',
              'success',
            );
            setAsking(null);
            refresh();
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </section>
  );
};
