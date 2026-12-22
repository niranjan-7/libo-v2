import React, { useState } from 'react';
import { OrgRole } from '@library/contracts';
import { Truck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { AskBranchDialog } from './AskBranchDialog';
import { useBranchAvailability, WhichBook } from './queries';

/** On a book's page, for staff: which other branches could send a copy. Nothing when none can. */
export const OtherBranches: React.FC<{ of: WhichBook; title: string }> = ({ of, title }) => {
  const { currentRole, activeLibrary } = useAuth();
  const isStaff = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN || activeLibrary?.role === 'LIBRARIAN';
  const { data } = useBranchAvailability(of, isStaff);
  const [asking, setAsking] = useState(false);
  if (!isStaff || !data?.length) return null;

  const counts = new Map<string, number>();
  data.forEach((o) => counts.set(o.libraryName, (counts.get(o.libraryName) ?? 0) + o.available));
  return (
    <Card style={{ padding: '14px 20px' }}>
      <div className="event-row">
        <Truck size={18} color="var(--accent)" aria-hidden="true" />
        <span style={{ flex: '1 1 220px' }}>
          Also on the shelf at {[...counts].map(([name, n]) => `${name} (${n})`).join(', ')}
        </span>
        <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
          Ask for a copy
        </Button>
      </div>
      {asking && <AskBranchDialog of={of} title={title} onClose={() => setAsking(false)} />}
    </Card>
  );
};
