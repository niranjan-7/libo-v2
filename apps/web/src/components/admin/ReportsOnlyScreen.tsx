import React from 'react';
import { useDeskIds } from '../circulation/desk/queries';
import { PageHead } from '../ui/PageHead';
import { ReportExports } from './ReportExports';

/** For a custom role that may run reports: the downloads, without the rest of the analytics page. */
export const ReportsOnlyScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  return (
    <div>
      <PageHead title="Reports" about="Download loans, fines, the catalog and more." />
      {orgId && libraryId && <ReportExports orgId={orgId} libraryId={libraryId} />}
    </div>
  );
};
