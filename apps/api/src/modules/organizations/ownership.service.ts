import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { OwnershipOfferDto } from '@library/contracts';
import { Db } from '../../common/auth/sessions';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { changeOwner, MAKE_STAFF_EVERYWHERE } from './change-owner';

const OFFER_DAYS = 7;

/** Handing an organization over: the owner offers it to a member, who takes it or not. */
@Injectable()
export class OwnershipService {
  private readonly logger = new Logger(OwnershipService.name);

  constructor(
    private readonly controlPlane: DataSource,
    private readonly tenants: TenantConnectionService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Open offers this person made or was made. */
  async offersOf(userId: string): Promise<OwnershipOfferDto[]> {
    return this.controlPlane.query(
      `SELECT f."organization_id" AS "organizationId", o."name" AS "organizationName", f."expires_at" AS "expiresAt",
              f."from_user_id" AS "fromUserId", COALESCE(a."display_name", a."email") AS "fromName",
              f."to_user_id" AS "toUserId", COALESCE(b."display_name", b."email") AS "toName"
       FROM "ownership_offers" f
       JOIN "organizations" o ON o."organization_id" = f."organization_id"
       JOIN "users" a ON a."user_id" = f."from_user_id"
       JOIN "users" b ON b."user_id" = f."to_user_id"
       WHERE (f."from_user_id" = $1 OR f."to_user_id" = $1) AND f."expires_at" > NOW()
       ORDER BY f."created_at"`,
      [userId],
    );
  }

  async offer(organizationId: string, ownerId: string, toUserId: string): Promise<OwnershipOfferDto> {
    if (toUserId === ownerId) throw new BadRequestException('You already own this organization.');
    const [member] = await this.controlPlane.query(
      `SELECT m."status" AS "membership", u."status" AS "account"
       FROM "org_memberships" m JOIN "users" u ON u."user_id" = m."user_id" WHERE m."organization_id" = $1 AND m."user_id" = $2`,
      [organizationId, toUserId],
    );
    if (!member) throw new NotFoundException('Only a member of the organization can take it over. Invite them first.');
    if (member.membership !== 'ACTIVE') throw new BadRequestException("This person's membership is suspended.");
    if (member.account !== 'ACTIVE') throw new BadRequestException('This person has to sign in once before they can take over.');

    await this.controlPlane.transaction(async (manager) => {
      const made = await manager.query(
        `INSERT INTO "ownership_offers" AS f ("organization_id", "from_user_id", "to_user_id", "expires_at")
         VALUES ($1, $2, $3, NOW() + make_interval(days => $4))
         ON CONFLICT ("organization_id") DO UPDATE
           SET "from_user_id" = $2, "to_user_id" = $3, "created_at" = NOW(), "expires_at" = EXCLUDED."expires_at"
           WHERE f."expires_at" <= NOW()
         RETURNING 1`,
        [organizationId, ownerId, toUserId, OFFER_DAYS],
      );
      if (made.length === 0) throw new ConflictException('It is already offered to someone. Take that back first.');
      await this.log(manager, organizationId, ownerId, 'OWNERSHIP_OFFERED', { toUserId });
    });

    const offer = (await this.offersOf(ownerId)).find((o) => o.organizationId === organizationId);
    if (!offer) throw new ConflictException('The offer was already answered.');
    await this.tell(organizationId, toUserId, 'OWNERSHIP_OFFERED', `${offer.fromName} wants to hand ${offer.organizationName} over to you`,
      `You would become its owner. Open My Account to accept or decline, within ${OFFER_DAYS} days.`);
    return offer;
  }

  /** The owner takes the offer back, or the other person declines it. */
  async withdraw(organizationId: string, userId: string): Promise<void> {
    const offer = (await this.offersOf(userId)).find((o) => o.organizationId === organizationId);
    const declined = offer?.toUserId === userId;
    const gone = await this.controlPlane.transaction(async (manager) => {
      const [, removed] = await manager.query(
        `DELETE FROM "ownership_offers" WHERE "organization_id" = $1 AND ("from_user_id" = $2 OR "to_user_id" = $2)`,
        [organizationId, userId],
      );
      if (!removed) return true;
      await this.log(manager, organizationId, userId, declined ? 'OWNERSHIP_DECLINED' : 'OWNERSHIP_OFFER_WITHDRAWN', { toUserId: offer?.toUserId });
      return false;
    });
    if (gone || !offer) throw new NotFoundException('This offer is no longer open.');
    if (declined) {
      await this.tell(organizationId, offer.fromUserId, 'OWNERSHIP_DECLINED', `${offer.toName} declined to take over ${offer.organizationName}`,
        'You are still its owner. You can offer it to someone else in the Organization Hub.');
    }
  }

  async accept(organizationId: string, userId: string): Promise<void> {
    const offer = await this.controlPlane.transaction(async (manager) => {
      // Locked: taking it back at this moment has to wait, and then finds nothing.
      const [open] = await manager.query(
        `SELECT f."from_user_id" AS "fromUserId", o."name" AS "organizationName", COALESCE(b."display_name", b."email") AS "toName",
                EXISTS (SELECT 1 FROM "org_memberships" m WHERE m."organization_id" = f."organization_id"
                        AND m."user_id" = f."from_user_id" AND m."role" = 'OWNER') AS "stillOwner"
         FROM "ownership_offers" f
         JOIN "organizations" o ON o."organization_id" = f."organization_id"
         JOIN "users" b ON b."user_id" = f."to_user_id"
         WHERE f."organization_id" = $1 AND f."to_user_id" = $2 AND f."expires_at" > NOW() FOR UPDATE OF f`,
        [organizationId, userId],
      );
      if (!open?.stillOwner) throw new NotFoundException('This offer is no longer open.');
      if (!(await changeOwner(manager, { organizationId, newOwnerId: userId, actorId: userId, how: 'ACCEPTED' }))) {
        throw new ConflictException("You can't take over this organization at the moment.");
      }
      return open;
    });

    // The owner role already lets them in everywhere; this keeps the branches' own staff lists right.
    await this.tenants.withTenant(organizationId, (db) => db.query(MAKE_STAFF_EVERYWHERE, [userId])).catch((err) =>
      this.logger.warn(`The new owner of ${organizationId} is not on its branches' staff lists: ${(err as Error).message}`),
    );
    await this.tell(organizationId, offer.fromUserId, 'OWNERSHIP_ACCEPTED', `${offer.toName} now owns ${offer.organizationName}`,
      'You are an admin of it from now on.');
  }

  private log(db: Db, organizationId: string, actorId: string, action: string, metadata: object): Promise<unknown> {
    return db.query(
      `INSERT INTO "control_plane_audit_logs" ("organization_id", "actor_user_id", "action", "metadata") VALUES ($1, $2, $3, $4)`,
      [organizationId, actorId, action, JSON.stringify(metadata)],
    );
  }

  /** The offer stands without it: it is on their account page too. */
  private async tell(organizationId: string, userId: string, eventType: string, title: string, body: string): Promise<void> {
    await this.notifications
      .createNotification(organizationId, { userId, eventType, title, body, payload: {}, dedupeKey: `ownership:${randomUUID()}` })
      .catch((err) => this.logger.warn(`Could not tell ${userId} about ${eventType}: ${(err as Error).message}`));
  }
}
