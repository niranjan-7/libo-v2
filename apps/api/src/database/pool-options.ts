import { ConfigService } from '@nestjs/config';

const num = (config: ConfigService, key: string, fallback: number) => {
  const raw = config.get<string | number>(key);
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/**
 * node-postgres pool settings shared by the control-plane and tenant pools, so a
 * slow or stuck database fails fast instead of holding requests (and connections) forever.
 *
 * - connectionTimeoutMillis: give up waiting for a free connection / a new connection.
 * - statement_timeout: Postgres cancels any statement running longer than this (SQLSTATE 57014).
 * - query_timeout: the client gives up even if the server never answers (network partition).
 * - idle_in_transaction_session_timeout: frees locks held by an abandoned transaction.
 */
export function poolOptions(config: ConfigService, max: number) {
  const statementTimeout = num(config, 'DB_STATEMENT_TIMEOUT_MS', 15_000);
  return {
    max,
    idleTimeoutMillis: num(config, 'DB_POOL_IDLE_TIMEOUT_MS', 30_000),
    connectionTimeoutMillis: num(config, 'DB_CONNECT_TIMEOUT_MS', 5_000),
    statement_timeout: statementTimeout,
    query_timeout: statementTimeout > 0 ? statementTimeout + 2_000 : undefined,
    idle_in_transaction_session_timeout: num(config, 'DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', 30_000),
    application_name: 'libo-api',
  };
}

export const poolSize = (config: ConfigService, key: string, fallback: number) => Math.max(1, num(config, key, fallback));
