import { types } from 'pg';

/**
 * Postgres DATE values are calendar days. By default the pg driver turns them
 * into a JS Date at local midnight, and toISOString() then shifts them a day
 * back on any server east of UTC (1902-01-01 became 1901-12-31 in India).
 * Return them as their plain 'YYYY-MM-DD' text instead.
 */
const DATE_OID = 1082;
types.setTypeParser(DATE_OID, (value: string) => value);
