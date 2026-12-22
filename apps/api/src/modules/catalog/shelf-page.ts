import { NotFoundException } from '@nestjs/common';
import { ShelfPageDto } from '@library/contracts';
import { DataSource } from 'typeorm';

/** What belongs on one shelf, for whoever scans its label: which books, which are out, and what readers think of them. */
export async function shelfPage(db: DataSource, libraryId: string, shelfId: string): Promise<ShelfPageDto> {
  const [shelf] = await db.query(
    `SELECT s."location_id" AS "shelfId", s."code", s."name", f."name" AS "floorName"
     FROM "locations" s JOIN "library_floors" f USING ("floor_id")
     WHERE s."location_id" = $1 AND s."library_id" = $2 AND s."location_type" = 'SHELF'`,
    [shelfId, libraryId],
  );
  if (!shelf) throw new NotFoundException('That shelf is not in this library.');
  const books = await db.query(
    `SELECT b."book_id" AS "bookId", b."title", NULLIF(b."cover_url", '') AS "coverUrl",
            (SELECT a."name" FROM "book_authors" ba JOIN "authors" a USING ("author_id") WHERE ba."book_id" = b."book_id" ORDER BY a."name" LIMIT 1) AS "authorName",
            COUNT(*) FILTER (WHERE c."status" = 'AVAILABLE')::int AS "available",
            COUNT(*) FILTER (WHERE c."status" IN ('LOANED', 'ON_HOLD'))::int AS "onLoan",
            COUNT(*) FILTER (WHERE c."status" = 'AVAILABLE' AND c."reference_only")::int AS "referenceOnly",
            (SELECT ROUND(AVG(r."rating"), 1)::float FROM "reviews" r WHERE r."book_id" = b."book_id" AND r."status" = 'PUBLISHED') AS "rating",
            (SELECT COUNT(*)::int FROM "reviews" r WHERE r."book_id" = b."book_id" AND r."status" = 'PUBLISHED') AS "reviewCount"
     FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
     WHERE c."library_id" = $1 AND c."home_location_id" = $2 AND c."status" IN ('AVAILABLE', 'LOANED', 'ON_HOLD')
     GROUP BY b."book_id" ORDER BY b."title" LIMIT 500`,
    [libraryId, shelfId],
  );
  return { ...shelf, books };
}
