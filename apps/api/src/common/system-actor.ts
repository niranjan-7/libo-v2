/**
 * Actor id recorded in audit logs for work done by the system itself
 * (scheduled jobs, automatic expiries). Audit actor columns are UUIDs, so this
 * is the nil UUID rather than a label like "SYSTEM".
 */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';
