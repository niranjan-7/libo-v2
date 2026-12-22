import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { periodicalsApi, referenceApi } from '../../api/engagement';
import { Tabs } from '../ui/Tabs';
import { ConditionAlertsTab } from './ConditionAlertsTab';
import { useCopyCare } from './queries';
import { PeriodicalsTab } from './PeriodicalsTab';
import { ReferenceTab } from './ReferenceTab';
import { ReplacementsTab } from './ReplacementsTab';
import { StocktakeTab } from './StocktakeTab';
import { WeedingTab } from './WeedingTab';

const TABS = ['replacements', 'alerts', 'stocktake', 'weeding', 'reference', 'periodicals'] as const;
type Tab = (typeof TABS)[number];

/** Replacing, repairing, counting and weeding copies. */
export const CopyCareScreen: React.FC<{ onSelectBook: (bookId: string) => void }> = ({ onSelectBook }) => {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'replacements';
  const replacements = useCopyCare(['replacements', 'open'], (o, l) => api.copyCare.getReplacements(o, l, 'open'));
  const alerts = useCopyCare(['alerts'], api.copyCare.getAlerts);
  const reference = useCopyCare(['reference'], referenceApi.list);
  const periodicals = useCopyCare(['periodicals'], periodicalsApi.list);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: '28px', fontWeight: 700, margin: '0 0 6px' }}>Copy Care</h1>
        <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
          Replace worn or lost copies, count what is on the shelves, choose what is read here only, and check in magazines.
        </p>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <Tabs
          tabs={[
            { id: 'replacements', label: 'Replacements', count: replacements.data?.openCount || undefined },
            { id: 'alerts', label: 'Condition alerts', count: alerts.data?.length || undefined },
            { id: 'stocktake', label: 'Stocktake' },
            { id: 'weeding', label: 'Weeding' },
            { id: 'reference', label: 'Read here only', count: reference.data?.items.length || undefined },
            { id: 'periodicals', label: 'Magazines', count: periodicals.data?.filter((p) => p.late || p.missing.length > 0).length || undefined },
          ]}
          activeTab={tab}
          onChange={(id) => setParams(id === 'replacements' ? {} : { tab: id }, { replace: true })}
        />
      </div>
      {tab === 'replacements' && <ReplacementsTab open={replacements} onSelectBook={onSelectBook} />}
      {tab === 'alerts' && <ConditionAlertsTab query={alerts} />}
      {tab === 'stocktake' && <StocktakeTab />}
      {tab === 'weeding' && <WeedingTab onSelectBook={onSelectBook} />}
      {tab === 'reference' && <ReferenceTab query={reference} onSelectBook={onSelectBook} />}
      {tab === 'periodicals' && <PeriodicalsTab query={periodicals} onSelectBook={onSelectBook} />}
    </div>
  );
};
