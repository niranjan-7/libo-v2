import { EntityManager } from 'typeorm';

export interface FineReduction {
  fineId: string;
  before: number;
  after: number;
}

/**
 * Takes up to `upTo` off what a reader still owes, oldest fines first. A fine brought to
 * nothing becomes WAIVED; one brought down stays UNPAID with less outstanding.
 */
export async function reduceFines(
  manager: EntityManager,
  who: { libraryId: string; readerUserId: string; fineIds?: string[] },
  upTo: number,
): Promise<{ total: number; reductions: FineReduction[] }> {
  // Locked in id order like every other change to several fines, then used up oldest first.
  const fines = (await lockOwedFines(manager, who)).sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );
  let left = Math.round(upTo * 100);
  const reductions: FineReduction[] = [];
  for (const fine of fines) {
    const owed = Math.round(parseFloat(fine.outstanding_amount) * 100);
    const taken = Math.min(owed, left);
    if (taken <= 0) continue;
    left -= taken;
    const after = (owed - taken) / 100;
    await manager.query(
      `UPDATE "fines" SET "outstanding_amount" = $2, "status" = CASE WHEN $2::numeric = 0 THEN 'WAIVED' ELSE "status" END,
         "updated_at" = NOW()
       WHERE "fine_id" = $1`,
      [fine.fine_id, after],
    );
    reductions.push({ fineId: fine.fine_id, before: owed / 100, after });
  }
  return { total: reductions.reduce((sum, r) => sum + Math.round((r.before - r.after) * 100), 0) / 100, reductions };
}

export function lockOwedFines(
  manager: EntityManager,
  who: { libraryId: string; readerUserId: string; fineIds?: string[] },
): Promise<any[]> {
  return manager.query(
    `SELECT * FROM "fines"
     WHERE "library_id" = $1 AND "reader_user_id" = $2 AND "status" IN ('UNPAID', 'PARTIALLY_PAID')
       AND ($3::uuid[] IS NULL OR "fine_id" = ANY($3::uuid[]))
     ORDER BY "fine_id" FOR UPDATE`,
    [who.libraryId, who.readerUserId, who.fineIds ?? null],
  );
}
