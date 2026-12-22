import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { Tabs } from '../ui/Tabs';
import { ConditionAlertsTab } from './ConditionAlertsTab';
import { useCopyCare } from './queries';
import { ReplacementsTab } from './ReplacementsTab';
import { StocktakeTab } from './StocktakeTab';
import { WeedingTab } from './WeedingTab';

const TABS = ['replacements', 'alerts', 'stocktake', 'weeding'] as const;
type Tab = (typeof TABS)[number];

/** Replacing, repairing, counting and weeding copies. */
export const CopyCareScreen: React.FC<{ onSelectBook: (bookId: string) => void }> = ({ onSelectBook }) => {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'replacements';
  const replacements = useCopyCare(['replacements', 'open'], (o, l) => api.copyCare.getReplacements(o, l, 'open'));
  const alerts = useCopyCare(['alerts'], api.copyCare.getAlerts);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: '28px', fontWeight: 700, margin: '0 0 6px' }}>Copy Care</h1>
        <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
          Replace worn or lost copies, check ones that keep getting worse, and count what is on the shelves.
        </p>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <Tabs
          tabs={[
            { id: 'replacements', label: 'Replacements', count: replacements.data?.openCount || undefined },
            { id: 'alerts', label: 'Condition alerts', count: alerts.data?.length || undefined },
            { id: 'stocktake', label: 'Stocktake' },
            { id: 'weeding', label: 'Weeding' },
          ]}
          activeTab={tab}
          onChange={(id) => setParams(id === 'replacements' ? {} : { tab: id }, { replace: true })}
        />
      </div>
      {tab === 'replacements' && <ReplacementsTab open={replacements} onSelectBook={onSelectBook} />}
      {tab === 'alerts' && <ConditionAlertsTab query={alerts} />}
      {tab === 'stocktake' && <StocktakeTab />}
      {tab === 'weeding' && <WeedingTab onSelectBook={onSelectBook} />}
    </div>
  );
};
