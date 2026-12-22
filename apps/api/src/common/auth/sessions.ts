import * as jwt from 'jsonwebtoken';
import { EntityManager } from 'typeorm';

export const SESSION_DAYS = 7;

/** A DataSource or an EntityManager. */
export type Db = Pick<EntityManager, 'query'>;

export interface LiveSession {
  email: string;
  twoFactorOn: boolean;
  /** Owner or admin of an organization */
  managesOrganization: boolean;
}

/** "Chrome on Windows": enough to recognise a device, without keeping the whole browser string. */
export function deviceName(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const pick = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(ua))?.[1];
  const browser = pick([
    [/Edg/, 'Edge'],
    [/OPR\//, 'Opera'],
    [/SamsungBrowser/, 'Samsung Internet'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ]);
  const system = pick([
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'Mac'],
    [/CrOS/, 'Chromebook'],
    [/Linux/, 'Linux'],
  ]);
  return [browser ?? 'Unknown browser', system].filter(Boolean).join(' on ');
}

/** Records a signed-in device and returns its token. Also clears out everyone's expired sessions. */
export async function openSession(
  db: Db,
  user: { userId: string; email: string },
  userAgent: string | undefined,
  secret: string,
): Promise<{ token: string; sessionId: string }> {
  await db.query(`DELETE FROM "user_sessions" WHERE "expires_at" < NOW()`);
  const [{ session_id: sessionId }] = await db.query(
    `INSERT INTO "user_sessions" ("user_id", "device", "expires_at")
     VALUES ($1, $2, NOW() + make_interval(days => $3)) RETURNING "session_id"`,
    [user.userId, deviceName(userAgent), SESSION_DAYS],
  );
  return { sessionId, token: signSessionToken({ ...user, sessionId }, secret) };
}

export const signSessionToken = (user: { userId: string; email: string; sessionId: string }, secret: string): string =>
  jwt.sign({ sub: user.userId, email: user.email, sid: user.sessionId }, secret, { expiresIn: `${SESSION_DAYS}d` });

/** Null once the session was signed out or has expired, or the account is no longer active. */
export async function findSession(db: Db, sessionId: string, userId: string): Promise<LiveSession | null> {
  const [row] = await db.query(
    `SELECT u."email", s."last_seen_at" < NOW() - INTERVAL '5 minutes' AS "stale", t."enabled_at" IS NOT NULL AS "twoFactorOn",
            EXISTS (SELECT 1 FROM "org_memberships" m
                    WHERE m."user_id" = u."user_id" AND m."status" = 'ACTIVE' AND m."role" IN ('OWNER', 'ADMIN')) AS "manages"
     FROM "user_sessions" s
     JOIN "users" u ON u."user_id" = s."user_id" AND u."status" = 'ACTIVE'
     LEFT JOIN "user_two_factor" t ON t."user_id" = u."user_id"
     WHERE s."session_id" = $1 AND s."user_id" = $2 AND s."expires_at" > NOW()`,
    [sessionId, userId],
  );
  if (!row) return null;
  if (row.stale) await db.query(`UPDATE "user_sessions" SET "last_seen_at" = NOW() WHERE "session_id" = $1`, [sessionId]);
  return { email: row.email, twoFactorOn: row.twoFactorOn, managesOrganization: row.manages };
}

export async function closeSession(db: Db, sessionId: string, userId: string): Promise<boolean> {
  const [, closed] = await db.query(`DELETE FROM "user_sessions" WHERE "session_id" = $1 AND "user_id" = $2`, [sessionId, userId]);
  return closed > 0;
}

export async function closeAllSessions(db: Db, userId: string): Promise<void> {
  await db.query(`DELETE FROM "user_sessions" WHERE "user_id" = $1`, [userId]);
}

export async function closeOtherSessions(db: Db, keepSessionId: string, userId: string): Promise<number> {
  const [, closed] = await db.query(`DELETE FROM "user_sessions" WHERE "user_id" = $1 AND "session_id" <> $2`, [userId, keepSessionId]);
  return closed;
}
