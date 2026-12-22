import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatShortDate } from '../../lib/dates';
import { dayName, dayText, openingStatus, useOpeningHours } from './openingHours';

/** "Open now · until 6:00 pm", opening to the week ahead. Nothing until the library sets its hours. */
export const OpeningHoursLine: React.FC = () => {
  const { data } = useOpeningHours().query;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const status = data && openingStatus(data, now);
  if (!data || !status) return null;

  return (
    <details style={{ marginTop: '8px', fontSize: '13px' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600, width: 'fit-content' }}>
        <Clock size={13} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: '6px' }} />
        <span style={{ color: status.open ? 'var(--status-success-text)' : 'var(--text)' }}>{status.text}</span>
      </summary>
      <dl
        aria-label="Opening hours this week"
        style={{ margin: '8px 0 0', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 20px' }}
      >
        {data.nextDays.map((day) => (
          <React.Fragment key={day.date}>
            <dt>
              {dayName(day.date)} <span style={{ color: 'var(--muted)' }}>{formatShortDate(day.date)}</span>
            </dt>
            <dd style={{ margin: 0, color: day.hours ? undefined : 'var(--muted)' }}>{dayText(day)}</dd>
          </React.Fragment>
        ))}
      </dl>
    </details>
  );
};
