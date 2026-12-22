import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CopyStatus, ReplacementReason, ReplacementSource } from '@library/contracts';
import { addCopyHistory } from './copy-history';

export async function hasOpenReplacement(manager: EntityManager, copyId: string): Promise<boolean> {
  const [open] = await manager.query(
    `SELECT 1 FROM "copy_replacements" WHERE "copy_id" = $1 AND "status" IN ('REQUESTED', 'APPROVED', 'ORDERED')`,
    [copyId],
  );
  return open !== undefined;
}

/** Opens a replacement request. The caller has locked the copy, so a second request can't slip in. */
export async function raiseReplacement(
  manager: EntityManager,
  copy: { copy_id: string; edition_id: string; barcode: string; status: string },
  request: {
    libraryId: string;
    actorUserId: string;
    reason: ReplacementReason;
    source: ReplacementSource;
    notes?: string;
    estimatedCost?: number;
    /** The return it was raised on, so undoing the return can take it back */
    loanId?: string;
  },
): Promise<string> {
  if (copy.status === CopyStatus.WITHDRAWN) {
    throw new ConflictException(`${copy.barcode} is withdrawn, so it doesn't need replacing.`);
  }
  if (copy.status === CopyStatus.IN_TRANSIT) throw new ConflictException(`${copy.barcode} is on its way to another branch.`);
  if (await hasOpenReplacement(manager, copy.copy_id)) throw new ConflictException(`${copy.barcode} already has an open replacement request.`);

  const [row] = await manager.query(
    `INSERT INTO "copy_replacements"
       ("library_id", "copy_id", "reason", "source", "notes", "estimated_cost", "requested_by_user_id")
     VALUES ($1, $2, $3, $4, $5,
             COALESCE($6, (SELECT "replacement_cost" FROM "book_editions" WHERE "edition_id" = $7)), $8)
     RETURNING "replacement_id"`,
    [
      request.libraryId,
      copy.copy_id,
      request.reason,
      request.source,
      request.notes?.trim() || null,
      request.estimatedCost ?? null,
      copy.edition_id,
      request.actorUserId,
    ],
  );
  await addCopyHistory(manager, {
    libraryId: request.libraryId,
    copyId: copy.copy_id,
    actorUserId: request.actorUserId,
    kind: 'REPLACEMENT_REQUESTED',
    loanId: request.loanId,
    note: request.notes,
  });
  return row.replacement_id;
}
