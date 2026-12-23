import { Db } from '../../common/auth/sessions';

/** An owner works in every branch, so they are staff wherever they are a member. */
export const MAKE_STAFF_EVERYWHERE = `
  UPDATE "library_memberships" SET "role" = 'LIBRARIAN', "custom_role_id" = NULL, "status" = 'ACTIVE' WHERE "user_id" = $1`;

/**
 * Makes a member the owner, and whoever was it an admin. Call it in a transaction. Returns false,
 * having changed nothing, when the person can't be the owner: no active member, or an account
 * nobody has signed in to yet.
 */
export async function changeOwner(
  db: Db,
  change: { organizationId: string; newOwnerId: string; actorId: string; how: 'ACCEPTED' | 'OPERATOR' },
): Promise<boolean> {
  const { organizationId, newOwnerId, actorId, how } = change;
  // Locked in one order, so that two changes at the same time wait for each other.
  const members: { userId: string; role: string; eligible: boolean }[] = await db.query(
    `SELECT m."user_id" AS "userId", m."role", (m."status" = 'ACTIVE' AND u."status" = 'ACTIVE') AS "eligible"
     FROM "org_memberships" m JOIN "users" u ON u."user_id" = m."user_id"
     WHERE m."organization_id" = $1 AND (m."role" = 'OWNER' OR m."user_id" = $2)
     ORDER BY m."user_id" FOR UPDATE OF m`,
    [organizationId, newOwnerId],
  );
  const next = members.find((m) => m.userId === newOwnerId);
  if (!next?.eligible || next.role === 'OWNER') return false;

  await db.query(
    `UPDATE "org_memberships" SET "role" = CASE WHEN "user_id" = $2 THEN 'OWNER' ELSE 'ADMIN' END
     WHERE "organization_id" = $1 AND ("role" = 'OWNER' OR "user_id" = $2)`,
    [organizationId, newOwnerId],
  );
  await db.query(`DELETE FROM "ownership_offers" WHERE "organization_id" = $1`, [organizationId]);
  await db.query(
    `INSERT INTO "control_plane_audit_logs" ("organization_id", "actor_user_id", "action", "metadata") VALUES ($1, $2, 'OWNER_CHANGED', $3)`,
    [
      organizationId,
      actorId,
      JSON.stringify({ previousOwnerIds: members.filter((m) => m.role === 'OWNER').map((m) => m.userId), newOwnerId, previousRole: next.role, how }),
    ],
  );
  return true;
}
