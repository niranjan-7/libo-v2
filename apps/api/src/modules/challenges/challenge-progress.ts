import { audienceSql } from '../catalog/book-audience';

interface Db {
  query(sql: string, params?: unknown[]): Promise<any>;
}

/**
 * SQL for the books that count: returned to the challenge's library between its first and last day, still
 * in the reader's history, and of its category or audience. Each title counts once. Needs "challenges" c.
 */
export const COUNTED_LOANS = `"loans" l
  JOIN "libraries" lib ON lib."library_id" = l."library_id"
  JOIN "book_copies" bc ON bc."copy_id" = l."copy_id"
  JOIN "book_editions" be ON be."edition_id" = bc."edition_id"
  JOIN "books" b ON b."book_id" = be."book_id"`;
export const COUNTS = `l."library_id" = c."library_id" AND l."status" = 'RETURNED' AND l."in_reader_history"
  AND l."reader_user_id" IS NOT NULL
  AND (l."returned_at" AT TIME ZONE lib."timezone")::date BETWEEN c."starts_on" AND c."ends_on"
  AND (c."category_id" IS NULL OR EXISTS (
    SELECT 1 FROM "book_categories" g WHERE g."book_id" = b."book_id" AND g."category_id" = c."category_id"))
  AND (c."audience" IS NULL OR ${audienceSql('b')} = c."audience")`;

export interface CompletedChallenge {
  challengeId: string;
  userId: string;
  title: string;
  targetBooks: number;
}

export const completionKey = (challengeId: string, userId: string) => `challenge-done:${challengeId}:${userId}`;

/** Marks who has just reached a target and gives them its badge: one reader's challenges, or one challenge's readers. */
export async function completeChallenges(
  db: Db,
  only: { libraryId: string; readerUserId: string } | { challengeId: string },
): Promise<CompletedChallenge[]> {
  const [where, params] =
    'challengeId' in only
      ? [`c."challenge_id" = $1`, [only.challengeId]]
      : [`c."library_id" = $1 AND l."reader_user_id" = $2`, [only.libraryId, only.readerUserId]];
  return db.query(
    `WITH "reached" AS (
       SELECT c."challenge_id", l."reader_user_id" AS "user_id"
       FROM "challenges" c, ${COUNTED_LOANS}
       WHERE ${COUNTS} AND ${where}
       GROUP BY c."challenge_id", l."reader_user_id"
       HAVING COUNT(DISTINCT b."book_id") >= c."target_books"
     ), "done" AS (
       INSERT INTO "challenge_entries" AS e ("challenge_id", "user_id", "completed_at")
       SELECT "challenge_id", "user_id", NOW() FROM "reached"
       ON CONFLICT ("challenge_id", "user_id") DO UPDATE SET "completed_at" = NOW() WHERE e."completed_at" IS NULL
       RETURNING "challenge_id", "user_id"
     ), "awarded" AS (
       INSERT INTO "reader_badges" ("user_id", "badge_id", "earned_at")
       SELECT d."user_id", c."badge_id", NOW() FROM "done" d JOIN "challenges" c USING ("challenge_id")
       ON CONFLICT DO NOTHING
     )
     SELECT c."challenge_id" AS "challengeId", d."user_id" AS "userId", c."title", c."target_books" AS "targetBooks"
     FROM "done" d JOIN "challenges" c USING ("challenge_id")`,
    params,
  );
}

/** After a return is undone: takes back what that return completed, if the reader is now short of the target. */
export async function takeBackChallenges(db: Db, libraryId: string, readerUserId: string, returnedAt: Date): Promise<void> {
  const [taken]: [{ challenge_id: string; badge_id: string }[], number] = await db.query(
    `UPDATE "challenge_entries" e SET "completed_at" = NULL
     FROM "challenges" c
     WHERE c."challenge_id" = e."challenge_id" AND c."library_id" = $1 AND e."user_id" = $2 AND e."completed_at" >= $3
       AND (SELECT COUNT(DISTINCT b."book_id") FROM ${COUNTED_LOANS} WHERE ${COUNTS} AND l."reader_user_id" = $2) < c."target_books"
     RETURNING c."challenge_id", c."badge_id"`,
    [libraryId, readerUserId, returnedAt],
  );
  if (taken.length === 0) return;
  await db.query(`DELETE FROM "reader_badges" WHERE "user_id" = $1 AND "badge_id" = ANY($2::uuid[])`, [
    readerUserId,
    taken.map((t) => t.badge_id),
  ]);
  await db.query(`DELETE FROM "notifications" WHERE "dedupe_key" = ANY($1)`, [
    taken.map((t) => completionKey(t.challenge_id, readerUserId)),
  ]);
}

export const completionNotice = (done: CompletedChallenge, libraryId: string) => ({
  userId: done.userId,
  libraryId,
  eventType: 'CHALLENGE_COMPLETED',
  title: `Challenge completed: ${done.title}`,
  body: `You read ${done.targetBooks} ${done.targetBooks === 1 ? 'book' : 'books'} for "${done.title}" and earned its badge. Well done!`,
  dedupeKey: completionKey(done.challengeId, done.userId),
  payload: { challengeId: done.challengeId },
});
