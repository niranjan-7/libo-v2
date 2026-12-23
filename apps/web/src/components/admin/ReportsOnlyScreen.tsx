import React from 'react';
import { useDeskIds } from '../circulation/desk/queries';
import { PageHead } from '../ui/PageHead';
import { ReportExports } from './ReportExports';
import { Trends } from './Trends';

/** For a custom role that may run reports: the downloads, without the rest of the analytics page. */
export const ReportsOnlyScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  return (
    <div>
      <PageHead title="Reports" about="How the library is doing, and loans, fines and the catalog as downloads." />
      <Trends />
      {orgId && libraryId && <ReportExports orgId={orgId} libraryId={libraryId} />}
    </div>
  );
};
