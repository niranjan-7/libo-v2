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
): Promise<void> {
  await manager.query(
    `INSERT INTO "copy_history"
       ("library_id", "copy_id", "loan_id", "kind", "old_condition", "new_condition", "note", "actor_user_id")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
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
}

/** Records a copy's new condition if it changed. Condition alerts are built from these entries. */
export async function recordCondition(
  manager: EntityManager,
  change: { libraryId: string; copyId: string; actorUserId: string; from: CopyCondition; to: CopyCondition; loanId?: string },
): Promise<void> {
  if (change.from === change.to) return;
  await addCopyHistory(manager, {
    ...change,
    kind: 'CONDITION',
    oldCondition: change.from,
    newCondition: change.to,
  });
}
