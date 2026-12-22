import { WeedingCandidateDto } from '@library/contracts';

interface Queryable {
  query(sql: string, params?: any[]): Promise<any>;
}

/**
 * Copies that could leave the collection: not borrowed for `years`, damaged, or more
 * than the last year ever needed at once. Copies on loan or on hold are never listed,
 * and a copy must have been here a year before it can count as surplus.
 */
export async function weedingCandidates(
  db: Queryable,
  libraryId: string,
  years: number,
  limit: number,
): Promise<WeedingCandidateDto[]> {
  return db.query(
    `WITH usage AS (
       SELECT "copy_id", MAX(COALESCE("returned_at", "checked_out_at")) AS "last", COUNT(*)::int AS "loans"
       FROM "loans" WHERE "library_id" = $1 GROUP BY "copy_id"
     ),
     recent AS (
       SELECT c."edition_id", l."loan_id", l."checked_out_at", l."returned_at"
       FROM "loans" l JOIN "book_copies" c ON c."copy_id" = l."copy_id"
       WHERE l."library_id" = $1 AND l."status" <> 'LOST'
         AND (l."returned_at" IS NULL OR l."returned_at" > NOW() - INTERVAL '1 year')
     ),
     peaks AS (
       SELECT "edition_id", MAX("n") AS "peak" FROM (
         SELECT a."edition_id", a."loan_id", COUNT(*) AS "n"
         FROM recent a
         JOIN recent o ON o."edition_id" = a."edition_id" AND o."checked_out_at" <= a."checked_out_at"
           AND (o."returned_at" IS NULL OR o."returned_at" > a."checked_out_at")
         GROUP BY a."edition_id", a."loan_id"
       ) x GROUP BY "edition_id"
     ),
     waiting AS (
       SELECT "edition_id", COUNT(*) AS "n" FROM "reservations"
       WHERE "library_id" = $1 AND "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')
       GROUP BY "edition_id"
     ),
     copies AS (
       SELECT c.*, u."last", COALESCE(u."loans", 0) AS "loans",
              COUNT(*) FILTER (WHERE c."status" <> 'DAMAGED') OVER (PARTITION BY c."edition_id") AS "owned",
              -- The least useful copy first
              ROW_NUMBER() OVER (
                PARTITION BY c."edition_id"
                ORDER BY (c."status" = 'AVAILABLE') DESC, (c."condition" = 'DAMAGED') DESC,
                         u."last" ASC NULLS FIRST, c."created_at", c."copy_id"
              ) AS "rank"
       FROM "book_copies" c
       LEFT JOIN usage u ON u."copy_id" = c."copy_id"
       WHERE c."library_id" = $1 AND c."status" IN ('AVAILABLE', 'ON_HOLD', 'LOANED', 'DAMAGED')
     ),
     flagged AS (
       SELECT c.*, ARRAY_REMOVE(ARRAY[
         CASE WHEN COALESCE(c."last", c."created_at") < NOW() - make_interval(years => $2) THEN 'UNUSED' END,
         CASE WHEN c."condition" = 'DAMAGED' OR c."status" = 'DAMAGED' THEN 'DAMAGED' END,
         CASE WHEN c."status" = 'AVAILABLE' AND c."created_at" < NOW() - INTERVAL '1 year'
               AND c."rank" <= c."owned" - GREATEST(1, COALESCE(p."peak", 0) + COALESCE(w."n", 0)) THEN 'SURPLUS' END
       ], NULL) AS "reasons"
       FROM copies c
       LEFT JOIN peaks p ON p."edition_id" = c."edition_id"
       LEFT JOIN waiting w ON w."edition_id" = c."edition_id"
       WHERE c."status" IN ('AVAILABLE', 'DAMAGED')
     )
     SELECT f."copy_id" AS "copyId", b."book_id" AS "bookId", f."barcode", b."title" AS "bookTitle",
            home."code" AS "shelfCode", f."condition", f."status", f."created_at" AS "addedAt",
            f."last" AS "lastLoanAt", f."loans" AS "totalLoans", f."reasons"
     FROM flagged f
     JOIN "book_editions" e ON e."edition_id" = f."edition_id"
     JOIN "books" b ON b."book_id" = e."book_id"
     LEFT JOIN "locations" home ON home."location_id" = f."home_location_id"
     WHERE CARDINALITY(f."reasons") > 0
     ORDER BY CARDINALITY(f."reasons") DESC, f."last" ASC NULLS FIRST, b."title", f."barcode"
     LIMIT $3`,
    [libraryId, years, limit],
  );
}
