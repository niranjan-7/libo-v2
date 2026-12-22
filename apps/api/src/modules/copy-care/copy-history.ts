import { EntityManager } from 'typeorm';
import { CopyCondition, CopyHistoryEntryDto } from '@library/contracts';

/** Best to worst, as an SQL array for comparing two conditions. */
export const CONDITION_ORDER = `ARRAY['NEW', 'GOOD', 'MINOR_WEAR', 'DAMAGED']::text[]`;

export async function addCopyHistory(
  manager: EntityManager,
  entry: {
    libraryId: string;
    copyId: string;
    actorUserId: string;
    kind: CopyHistoryEntryDto['kind'];
    loanId?: string | null;
    oldCondition?: CopyCondition;
    newCondition?: CopyCondition;
    note?: string | null;
  },
): Promise<string> {
  const [row] = await manager.query(
    `INSERT INTO "copy_history"
       ("library_id", "copy_id", "loan_id", "kind", "old_condition", "new_condition", "note", "actor_user_id")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING "entry_id"`,
    [
      entry.libraryId,
      entry.copyId,
      entry.loanId ?? null,
      entry.kind,
      entry.oldCondition ?? null,
      entry.newCondition ?? null,
      entry.note?.trim() || null,
      entry.actorUserId,
    ],
  );
  return row.entry_id;
}

/**
 * Records a copy's condition if it changed, or if there is something to say or show about it (`always`).
 * Condition alerts are built from these entries. Returns the entry a photo can be added to.
 */
export async function recordCondition(
  manager: EntityManager,
  change: { libraryId: string; copyId: string; actorUserId: string; from: CopyCondition; to: CopyCondition; loanId?: string; note?: string; always?: boolean },
): Promise<string | null> {
  if (change.from === change.to && !change.note?.trim() && !change.always) return null;
  return addCopyHistory(manager, {
    ...change,
    kind: 'CONDITION',
    oldCondition: change.from,
    newCondition: change.to,
  });
}

/** Whether a book came back in a state worth charging for. A new copy becoming merely good is ordinary use. */
export function gotWorse(from: CopyCondition, to: CopyCondition): boolean {
  const order = [CopyCondition.NEW, CopyCondition.GOOD, CopyCondition.MINOR_WEAR, CopyCondition.DAMAGED];
  return to !== CopyCondition.GOOD && order.indexOf(to) > order.indexOf(from);
}
