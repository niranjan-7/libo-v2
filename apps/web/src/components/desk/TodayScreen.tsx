import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { DeskTodayItem, DeskTodayList } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { formatDate, formatDateTime, formatTime } from '../../lib/dates';
import { circulationKey, useDeskIds } from '../circulation/desk/queries';
import { OpeningHoursLine } from '../opening-hours/OpeningHoursLine';
import { useCan } from '../shell/useCan';
import { paths } from '../shell/navigation';
import { OverdueMessageDialog } from './OverdueMessageDialog';
import { SeatCounter } from '../seats/SeatCounter';
import { Button } from '../ui/Button';
import { SectionStatus } from '../ui/SectionStatus';

const List: React.FC<{
  title: string;
  empty: string;
  to: string;
  list: DeskTodayList;
  tone?: 'bad' | 'warn' | 'good';
  when: (at: string) => string;
}> = ({ title, empty, to, list, tone = '', when }) => (
  <section aria-label={title} className="card today-list">
    <Link to={to} className="today-head">
      <strong className={list.count > 0 ? `book-row-meta ${tone}` : 'book-row-meta'}>{list.count}</strong>
      <span>{title}</span>
    </Link>
    {list.count === 0 ? (
      <p className="home-empty">{empty}</p>
    ) : (
      <ul>
        {list.items.map((item: DeskTodayItem) => (
          <li key={item.id}>
            <span>{item.title}</span>
            <small>{[item.readerName, item.at && when(item.at)].filter(Boolean).join(' · ')}</small>
          </li>
        ))}
        {list.count > list.items.length && (
          <li>
            <Link to={to}>See all {list.count}</Link>
          </li>
        )}
      </ul>
    )}
  </section>
);

/** What needs doing at the desk today. Every count opens the list it was counted from. */
export const TodayScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const query = useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'today'],
    queryFn: ({ signal }) => withSignal(signal, () => api.desk.today(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    refetchInterval: 5 * 60_000, // left open on the desk all day
  });
  const can = useCan();
  const [writing, setWriting] = useState(false);
  if (!libraryId) return null;
  const desk = (show: string) => `${paths.librarySection(libraryId, 'circulation')}?show=${show}`;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Today at the desk</h1>
          <p>{formatDate(new Date().toISOString())}</p>
          <OpeningHoursLine />
        </div>
        {can() && (
          <div className="head-actions">
            <Button iconLeft={<Megaphone size={14} />} onClick={() => setWriting(true)}>
              Write to overdue readers
            </Button>
          </div>
        )}
      </div>
      <SeatCounter />
      {writing && <OverdueMessageDialog onClose={() => setWriting(false)} />}
      <SectionStatus query={query} loadingMessage="Loading today's work...">
        {({ dueToday, readyForPickup, overdue, newMembers }) => (
          <div className="today-grid">
            <List title="Due back today" empty="Nothing is due back today." to={desk('due-today')} list={dueToday} when={(at) => `by ${formatTime(at)}`} />
            <List title="Ready to collect" empty="No holds are waiting to be collected." to={desk('ready')} list={readyForPickup} tone="good" when={(at) => `until ${formatDateTime(at)}`} />
            <List title="Overdue" empty="Nothing is overdue." to={desk('overdue')} list={overdue} tone="bad" when={(at) => `since ${formatDate(at)}`} />
            {can('MEMBERS') && (
              <List title="Asking to join" empty="Nobody is waiting to join." to={paths.librarySection(libraryId, 'members')} list={newMembers} tone="warn" when={(at) => `asked ${formatDate(at)}`} />
            )}
          </div>
        )}
      </SectionStatus>
    </div>
  );
};
