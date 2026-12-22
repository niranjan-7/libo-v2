import { EntityManager } from 'typeorm';
import { extractRow } from './circulation-sql';

/**
 * Puts a copy that is free again back to use, at its home shelf: set aside for the
 * first reader waiting for its edition, or available if nobody is.
 * Returns the reservation it went to. The caller has locked the copy. One that is only
 * read in the library never goes to a reader.
 */
export async function releaseCopy(
  manager: EntityManager,
  copy: { copyId: string; editionId: string; libraryId: string },
): Promise<Record<string, any> | null> {
  const [next] = await manager.query(
    `SELECT "reservation_id" FROM "reservations"
     WHERE "library_id" = $1 AND "edition_id" = $2 AND "status" = 'WAITLISTED'
       AND NOT EXISTS (SELECT 1 FROM "book_copies" WHERE "copy_id" = $3 AND "reference_only")
     ORDER BY "created_at" ASC
     LIMIT 1
     FOR UPDATE`,
    [copy.libraryId, copy.editionId, copy.copyId],
  );
  // The pickup countdown doesn't start until staff mark the copy ready.
  const allocated = next
    ? extractRow(
        await manager.query(
          `UPDATE "reservations"
           SET "status" = 'ALLOCATED', "assigned_copy_id" = $1, "allocated_at" = NOW()
           WHERE "reservation_id" = $2
           RETURNING *`,
          [copy.copyId, next.reservation_id],
        ),
      )
    : null;
  await manager.query(
    `UPDATE "book_copies"
     SET "status" = $2, "current_location_id" = "home_location_id", "updated_at" = NOW()
     WHERE "copy_id" = $1`,
    [copy.copyId, allocated ? 'ON_HOLD' : 'AVAILABLE'],
  );
  return allocated;
}
