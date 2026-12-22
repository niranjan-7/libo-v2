import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';

/** The desk offers Undo for 10 seconds; the server allows a little longer for a slow connection. */
export const UNDO_WINDOW_SECONDS = 60;

/**
 * The audit entry of something this person just did, which holds the state to put back.
 * Lock the entity's row first, so two undo clicks can't both get through.
 */
export async function findUndoable(
  manager: EntityManager,
  { libraryId, actorUserId, action, entityId }: { libraryId: string; actorUserId: string; action: string; entityId: string },
): Promise<{ oldValue: Record<string, any>; newValue: Record<string, any> }> {
  const [entry] = await manager.query(
    `SELECT "old_value", "new_value" FROM "system_audit_logs"
     WHERE "library_id" = $1 AND "actor_user_id" = $2 AND "action" = $3 AND "entity_id" = $4
       AND "created_at" > NOW() - make_interval(secs => $5)
     ORDER BY "created_at" DESC
     LIMIT 1`,
    [libraryId, actorUserId, action, entityId, UNDO_WINDOW_SECONDS],
  );
  if (!entry?.old_value) throw new ConflictException("It's too late to undo this.");
  return { oldValue: entry.old_value, newValue: entry.new_value ?? {} };
}
