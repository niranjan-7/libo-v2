import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, withSignal } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { linkFor } from './memberRows';

/** People the library added who haven't chosen a password yet, and a new link for whoever lost theirs. */
export const WaitingMembers: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const [links, setLinks] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ['members', orgId, libraryId, 'waiting'],
    queryFn: ({ signal }) => withSignal(signal, () => api.members.waiting(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const renew = useMutation({
    mutationFn: (userId: string) => api.members.renewLink(orgId!, libraryId!, userId),
    onSuccess: ({ token }, userId) => setLinks((all) => ({ ...all, [userId]: linkFor({ status: 'added', token }) })),
  });
  return (
    <SectionStatus query={query} loadingMessage="Loading members...">
      {(members) =>
        members.length === 0 ? (
          <EmptyState title="Everyone has signed in" description="People you import are listed here until they choose a password." />
        ) : (
          <ul className="card plain-list">
            {members.map((m) => (
              <li key={m.userId}>
                <div>
                  <strong>{m.name}</strong>
                  <p>{m.email}</p>
                  <small>
                    Card {m.cardNumber} · added {formatDate(m.addedAt)}
                  </small>
                  {links[m.userId] && (
                    <p>
                      <input readOnly className="copy-line" aria-label={`Link for ${m.name}`} value={links[m.userId]} onFocus={(e) => e.target.select()} />
                    </p>
                  )}
                  {renew.isError && renew.variables === m.userId && (
                    <p role="alert" className="form-problem">
                      {(renew.error as Error).message}
                    </p>
                  )}
                </div>
                <Button size="sm" disabled={renew.isPending} onClick={() => renew.mutate(m.userId)}>
                  New link
                </Button>
              </li>
            ))}
          </ul>
        )
      }
    </SectionStatus>
  );
};
