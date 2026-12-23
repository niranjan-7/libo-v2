import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TrendsDto } from '@library/contracts';
import { withSignal } from '../../api/client';
import { trendsApi } from '../../api/insight';
import { formatTime } from '../../lib/dates';
import { useCirculationPolicy, useDeskIds } from '../circulation/desk/queries';
import { SectionStatus } from '../ui/SectionStatus';

const monthLabel = (month: string, style: 'short' | 'long') =>
  new Intl.DateTimeFormat('en-IN', { month: style, ...(style === 'long' && { year: 'numeric' }), timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
const days = (n: number) => `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} ${n === 1 ? 'day' : 'days'}`;
const plural = (n: number, one: string) => `${n.toLocaleString('en-IN')} ${one}${n === 1 ? '' : 's'}`;

/** A clean top for an axis: 1, 2 or 5 times a power of ten. */
export function niceTop(max: number): number {
  if (max <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= max)!;
}

/** The numbers behind a chart, for reading or for a screen reader. */
const AsTable: React.FC<{ caption: string; head: string[]; rows: (string | number)[][] }> = ({ caption, head, rows }) => (
  <details className="chart-table">
    <summary>Show as a table</summary>
    <div className="table-responsive">
      <table className="data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              <th scope="row">{r[0]}</th>
              {r.slice(1).map((c, i) => (
                <td key={i}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </details>
);

const Chart: React.FC<{ title: string; about: string; children: React.ReactNode }> = ({ title, about, children }) => (
  <section className="card chart" aria-label={title}>
    <h3>{title}</h3>
    <p className="home-empty">{about}</p>
    {children}
  </section>
);

interface Column {
  key: string;
  tick: string;
  name: string;
  value: number | null;
}

/** Columns from one baseline; the highest and the latest carry their number, the rest show it on hover. */
const Columns: React.FC<{ label: string; columns: Column[]; show: (n: number) => string }> = ({ label, columns, show }) => {
  const [over, setOver] = useState<number | null>(null);
  const top = niceTop(Math.max(...columns.map((c) => c.value ?? 0)));
  const highest = columns.reduce((best, c, i) => ((c.value ?? 0) > (columns[best].value ?? 0) ? i : best), 0);
  const last = columns.length - 1;
  return (
    <div className="columns" role="img" aria-label={label} onPointerLeave={() => setOver(null)}>
      <div className="columns-axis" aria-hidden="true">
        {[top, top / 2, 0].map((n) => (
          <span key={n}>{n.toLocaleString('en-IN')}</span>
        ))}
      </div>
      <div className="columns-plot">
        {columns.map((c, i) => (
          <div key={c.key} className={`column ${over === i ? 'over' : ''}`} onPointerEnter={() => setOver(i)}>
            <div className="column-space">
              {over === i ? (
                <span className="chart-tip" style={{ bottom: `${(100 * (c.value ?? 0)) / top}%` }}>
                  <strong>{c.value === null ? 'None' : show(c.value)}</strong> {c.name}
                </span>
              ) : (
                (i === highest || i === last) &&
                over === null &&
                !!c.value && (
                  <span className="column-value" style={{ bottom: `${(100 * c.value) / top}%` }}>
                    {Math.round(c.value).toLocaleString('en-IN')}
                  </span>
                )
              )}
              <span className="column-bar" style={{ height: `${(100 * (c.value ?? 0)) / top}%` }} />
            </div>
            <small>{c.tick}</small>
          </div>
        ))}
      </div>
    </div>
  );
};

const BusyHours: React.FC<{ busiest: TrendsDto['busiest'] }> = ({ busiest }) => {
  const [over, setOver] = useState<string>('');
  const hours = busiest.map((b) => b.hour);
  const from = Math.min(9, ...hours);
  const to = Math.max(18, ...hours);
  const range = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const count = new Map(busiest.map((b) => [`${b.weekday}-${b.hour}`, b.count]));
  const max = Math.max(1, ...busiest.map((b) => b.count));
  const peak = busiest.reduce<TrendsDto['busiest'][number] | null>((best, b) => (!best || b.count > best.count ? b : best), null);
  return (
    <Chart title="Busiest hours" about="Checkouts and returns in the last 90 days. Stronger colour is busier.">
      {!peak ? (
        <p className="home-empty">Nothing lent or returned yet.</p>
      ) : (
        <>
          <p className="chart-lead">
            Busiest: <strong>{DAYS[peak.weekday]}</strong> around <strong>{hourLabel(peak.hour)}</strong>
          </p>
          <div className="heat-scroll">
            <div
              className="heat"
              role="img"
              aria-label={`Busiest on ${DAYS[peak.weekday]} around ${hourLabel(peak.hour)}. The table below has every hour.`}
              style={{ gridTemplateColumns: `40px repeat(${range.length}, minmax(16px, 1fr))` }}
              onPointerLeave={() => setOver('')}
            >
              {WEEK.map((d) => (
                <React.Fragment key={d}>
                  <small>{DAYS[d].slice(0, 3)}</small>
                  {range.map((h) => {
                    const n = count.get(`${d}-${h}`) ?? 0;
                    return (
                      <span
                        key={h}
                        className="heat-cell"
                        style={{ '--heat': `${n === 0 ? 0 : 15 + Math.round((85 * n) / max)}%` } as React.CSSProperties}
                        onPointerEnter={() => setOver(`${DAYS[d]}, ${hourLabel(h)}: ${n}`)}
                      />
                    );
                  })}
                </React.Fragment>
              ))}
              <span />
              {range.map((h) => (
                <small key={h}>{h % 3 === 0 ? hourLabel(h) : ''}</small>
              ))}
            </div>
          </div>
          <p className="chart-readout" aria-hidden="true">
            {over || 'Point at an hour to see its number.'}
          </p>
          <AsTable
            caption="Checkouts and returns by weekday and hour"
            head={['Hour', ...WEEK.map((d) => DAYS[d].slice(0, 3))]}
            rows={range.map((h) => [hourLabel(h), ...WEEK.map((d) => count.get(`${d}-${h}`) ?? 0)])}
          />
        </>
      )}
    </Chart>
  );
};

/** How the branch is doing over the past year. */
export const Trends: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const currency = useCirculationPolicy().data?.currencyCode ?? 'INR';
  const query = useQuery({
    queryKey: ['trends', orgId, libraryId],
    queryFn: ({ signal }) => withSignal(signal, () => trendsApi.get(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 10 * 60_000,
  });
  const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  return (
    <section aria-label="Trends" className="stack-form">
      <SectionStatus query={query} loadingMessage="Counting the past year...">
        {({ countedAt, months, busiest, genres, fines, holds }) => {
          const total = months.reduce((sum, m) => sum + m.loans, 0);
          const due = fines.charged - fines.waived;
          const rate = due > 0 ? Math.round((100 * fines.collected) / due) : null;
          const most = Math.max(1, ...genres.map((g) => g.loans));
          return (
            <div className="stack-form">
              <div>
                <h2 className="list-heading" style={{ marginBottom: '2px' }}>
                  The past twelve months
                </h2>
                <p className="home-empty">Counted at {formatTime(countedAt)}, at most once an hour.</p>
              </div>
              <div className="trend-tiles">
                <div className="card">
                  <small>Loans</small>
                  <strong>{total.toLocaleString('en-IN')}</strong>
                </div>
                <div className="card">
                  <small>Usual wait for a hold</small>
                  <strong>{holds.medianDays === null ? 'No holds yet' : days(holds.medianDays)}</strong>
                  <small>{holds.ready > 0 && `Half of ${plural(holds.ready, 'hold')} were ready sooner`}</small>
                </div>
                <div className="card">
                  <small>Fines collected</small>
                  <strong>{rate === null ? 'No fines yet' : `${rate}%`}</strong>
                  {rate !== null && <progress className="goal-progress" aria-label="Fines collected" max={100} value={rate} />}
                  <small>{fines.charged > 0 && `${money(fines.collected)} of ${money(due)}${fines.waived ? `, and ${money(fines.waived)} waived` : ''}`}</small>
                </div>
              </div>
              <div className="trend-charts">
                <Chart title="Loans per month" about="Books checked out">
                  <Columns
                    label={`Loans per month, ${plural(total, 'loan')} in all. The table below has every month.`}
                    columns={months.map((m) => ({ key: m.month, tick: monthLabel(m.month, 'short').slice(0, 3), name: monthLabel(m.month, 'long'), value: m.loans }))}
                    show={(n) => plural(n, 'loan')}
                  />
                  <AsTable caption="Loans per month" head={['Month', 'Loans']} rows={months.map((m) => [monthLabel(m.month, 'long'), m.loans])} />
                </Chart>
                <Chart title="Waiting for a hold" about="Days until half of the holds were ready, by month">
                  <Columns
                    label="Usual wait for a hold by month. The table below has every month."
                    columns={months.map((m) => ({ key: m.month, tick: monthLabel(m.month, 'short').slice(0, 3), name: monthLabel(m.month, 'long'), value: m.holdDays }))}
                    show={days}
                  />
                  <AsTable
                    caption="Usual wait for a hold"
                    head={['Month', 'Wait']}
                    rows={months.map((m) => [monthLabel(m.month, 'long'), m.holdDays === null ? 'No holds' : days(m.holdDays)])}
                  />
                </Chart>
                <BusyHours busiest={busiest} />
                <Chart title="Top genres" about="Loans by genre; a book can be in several">
                  {genres.length === 0 ? (
                    <p className="home-empty">Nothing lent yet.</p>
                  ) : (
                    <ul className="genre-bars">
                      {genres.map((g) => (
                        <li key={g.name}>
                          <span>{g.name}</span>
                          <span className="genre-track" aria-hidden="true">
                            <span style={{ width: `${(100 * g.loans) / most}%` }} />
                          </span>
                          <span>{g.loans.toLocaleString('en-IN')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Chart>
              </div>
            </div>
          );
        }}
      </SectionStatus>
    </section>
  );
};
