import { DataSource, EntityManager } from 'typeorm';
import { CopyStatus, REFERENCE_WEIGHTS, ReferenceReason, ReferenceRules, ReferenceSuggestionsDto } from '@library/contracts';
import { releaseCopy } from '../circulation/release-copy';
import { CONDITION_ORDER } from './copy-history';

export const DEFAULT_REFERENCE_RULES: ReferenceRules = { shortPages: 64, quickDays: 3, wornTimes: 2, queueLength: 3, minScore: 40 };
export const REFERENCE_RULES_KEY = 'reference_rules';
/** Loans before "usually back quickly" says anything about a copy */
const ENOUGH_LOANS = 3;
const MAX_LISTED = 200;
const SHORT_KINDS = String.raw`\m(comics?|graphic novels?|manga|magazines?|newspapers?)\M`;

/** Read in the library only, or lent again: then the first reader waiting gets it. The copy must be locked. */
export async function setReferenceOnly(
  manager: EntityManager,
  copy: { copy_id: string; edition_id: string; library_id: string; status: string },
  referenceOnly: boolean,
): Promise<void> {
  await manager.query(`UPDATE "book_copies" SET "reference_only" = $2, "updated_at" = NOW() WHERE "copy_id" = $1`, [copy.copy_id, referenceOnly]);
  if (!referenceOnly && copy.status === CopyStatus.AVAILABLE) {
    await releaseCopy(manager, { copyId: copy.copy_id, editionId: copy.edition_id, libraryId: copy.library_id });
  }
}

export async function loadReferenceRules(db: DataSource | EntityManager, libraryId: string): Promise<ReferenceRules> {
  const [row] = await db.query(`SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = $2`, [
    libraryId,
    REFERENCE_RULES_KEY,
  ]);
  return { ...DEFAULT_REFERENCE_RULES, ...row?.value };
}

/** Copies that might be better read in the library than lent, with why. Dismissed ones stay away for a while. */
export async function referenceSuggestions(db: DataSource, libraryId: string): Promise<ReferenceSuggestionsDto> {
  const rules = await loadReferenceRules(db, libraryId);
  const score = (Object.keys(REFERENCE_WEIGHTS) as ReferenceReason[])
    .map((reason) => `CASE WHEN x."${reason}" THEN ${REFERENCE_WEIGHTS[reason]} ELSE 0 END`)
    .join(' + ');
  const items = await db.query(
    `WITH "usage" AS (
       SELECT "copy_id", COUNT(*) FILTER (WHERE "status" = 'LOST') AS "lost", COUNT(*) FILTER (WHERE "status" = 'RETURNED') AS "returned",
              PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM "returned_at" - "checked_out_at") / 86400)
                FILTER (WHERE "status" = 'RETURNED') AS "days"
       FROM "loans" WHERE "library_id" = $1 GROUP BY "copy_id"
     ), "worse" AS (
       SELECT "copy_id", COUNT(*) AS "times" FROM "copy_history"
       WHERE "library_id" = $1 AND "kind" = 'CONDITION'
         AND array_position(${CONDITION_ORDER}, "new_condition"::text) > array_position(${CONDITION_ORDER}, "old_condition"::text)
       GROUP BY "copy_id"
     ), "lent" AS (
       SELECT "edition_id", COUNT(*) AS "copies" FROM "book_copies"
       WHERE "library_id" = $1 AND NOT "reference_only" AND "status" NOT IN ('LOST', 'WITHDRAWN', 'DAMAGED') GROUP BY "edition_id"
     ), "waiting" AS (
       SELECT "edition_id", COUNT(*) AS "readers" FROM "reservations" WHERE "library_id" = $1 AND "status" = 'WAITLISTED' GROUP BY "edition_id"
     ), x AS (
       SELECT c."copy_id", c."barcode", b."book_id", b."title", s."code",
              COALESCE(e."page_count" < $2, FALSE) OR e."format" ~* $6 OR EXISTS (
                SELECT 1 FROM "book_categories" bc JOIN "categories" g USING ("category_id")
                WHERE bc."book_id" = b."book_id" AND g."name" ~* $6) AS "SHORT",
              COALESCE(u."returned" >= ${ENOUGH_LOANS} AND u."days" <= $3, FALSE) AS "QUICK",
              COALESCE(w."times", 0) + COALESCE(u."lost", 0) >= $4 AS "WORN",
              l."copies" = 1 AND COALESCE(q."readers", 0) >= $5 AS "DEMAND"
       FROM "book_copies" c
       JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
       JOIN "lent" l USING ("edition_id")
       LEFT JOIN "waiting" q USING ("edition_id")
       LEFT JOIN "usage" u USING ("copy_id") LEFT JOIN "worse" w USING ("copy_id")
       LEFT JOIN "locations" s ON s."location_id" = c."home_location_id"
       WHERE c."library_id" = $1 AND NOT c."reference_only" AND c."status" NOT IN ('LOST', 'WITHDRAWN', 'DAMAGED')
         AND NOT EXISTS (SELECT 1 FROM "reference_dismissals" d WHERE d."copy_id" = c."copy_id" AND d."until" > NOW())
     )
     SELECT * FROM (
       SELECT x."copy_id" AS "copyId", x."book_id" AS "bookId", x."barcode", x."title" AS "bookTitle", x."code" AS "shelfCode",
              ${score} AS "score",
              ARRAY_REMOVE(ARRAY[CASE WHEN x."SHORT" THEN 'SHORT' END, CASE WHEN x."DEMAND" THEN 'DEMAND' END,
                                 CASE WHEN x."QUICK" THEN 'QUICK' END, CASE WHEN x."WORN" THEN 'WORN' END], NULL) AS "reasons"
       FROM x) y
     WHERE "score" >= $7 ORDER BY "score" DESC, "bookTitle", "barcode" LIMIT ${MAX_LISTED}`,
    [libraryId, rules.shortPages, rules.quickDays, rules.wornTimes, rules.queueLength, SHORT_KINDS, Math.max(1, rules.minScore)],
  );
  return { rules, items };
}
