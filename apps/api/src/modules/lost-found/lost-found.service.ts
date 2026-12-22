import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { FoundItemDto, StaffFoundItemDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { SaveFoundItemDto } from './lost-found.dto';

/** Things left behind in a library, and the readers who say they are theirs. */
@Injectable()
export class LostFoundService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  /** For readers: what is waiting, and how their own claims went in the last month. */
  async list(organizationId: string, libraryId: string, userId: string): Promise<FoundItemDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT i."item_id" AS "itemId", i."description", COALESCE(i."found_where", '') AS "foundWhere", i."found_on"::text AS "foundOn",
              c."status" AS "myClaim"
       FROM "found_items" i LEFT JOIN "found_item_claims" c ON c."item_id" = i."item_id" AND c."claimant_user_id" = $2
       WHERE i."library_id" = $1 AND (i."status" = 'FOUND' OR (c."status" IS NOT NULL AND i."closed_at" > NOW() - INTERVAL '30 days'))
       ORDER BY i."found_on" DESC, i."created_at" DESC LIMIT 200`,
      [libraryId, userId],
    );
  }

  /** For staff: with the private notes and who claimed what. Claimed items first. */
  async listForStaff(organizationId: string, libraryId: string): Promise<StaffFoundItemDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT i."item_id" AS "itemId", i."description", COALESCE(i."found_where", '') AS "foundWhere", i."found_on"::text AS "foundOn",
              COALESCE(i."private_note", '') AS "privateNote", i."status", i."closed_at" AS "closedAt", c."claims"
       FROM "found_items" i CROSS JOIN LATERAL (
         SELECT COALESCE(json_agg(json_build_object('userId', c."claimant_user_id", 'name', COALESCE(p."display_name", 'Reader'),
                  'message', c."message", 'status', c."status", 'at', c."created_at") ORDER BY c."created_at"), '[]') AS "claims",
                COUNT(*) FILTER (WHERE c."status" = 'OPEN') AS "open"
         FROM "found_item_claims" c LEFT JOIN "reader_profiles" p ON p."user_id" = c."claimant_user_id" WHERE c."item_id" = i."item_id"
       ) c
       WHERE i."library_id" = $1 AND (i."status" = 'FOUND' OR i."closed_at" > NOW() - INTERVAL '90 days')
       ORDER BY i."status" = 'FOUND' DESC, c."open" > 0 DESC, i."found_on" DESC, i."created_at" DESC LIMIT 300`,
      [libraryId],
    );
  }

  async save(organizationId: string, libraryId: string, staffUserId: string, itemId: string | null, dto: SaveFoundItemDto) {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    if (dto.foundOn > (await loadLibraryCalendar(db, libraryId)).localDate(new Date())) {
      throw new BadRequestException("The day it was found can't be in the future.");
    }
    const values = [libraryId, dto.description, dto.foundWhere || null, dto.foundOn, dto.privateNote || null];
    return db.transaction(async (manager) => {
      if (itemId) {
        await this.lock(manager, libraryId, itemId);
        await manager.query(
          `UPDATE "found_items" SET "description" = $2, "found_where" = $3, "found_on" = $4, "private_note" = $5
           WHERE "library_id" = $1 AND "item_id" = $6`,
          [...values, itemId],
        );
        return { itemId };
      }
      const [row] = await manager.query(
        `INSERT INTO "found_items" ("library_id", "description", "found_where", "found_on", "private_note", "logged_by_user_id")
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING "item_id"`,
        [...values, staffUserId],
      );
      await this.log(manager, organizationId, libraryId, staffUserId, 'FOUND_ITEM_LOGGED', row.item_id, { description: dto.description });
      return { itemId: row.item_id as string };
    });
  }

  async claim(organizationId: string, libraryId: string, userId: string, itemId: string, message: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const item = await this.lock(manager, libraryId, itemId);
      const added = await manager.query(
        `INSERT INTO "found_item_claims" ("item_id", "claimant_user_id", "message") VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING "item_id"`,
        [itemId, userId, message],
      );
      if (added.length === 0) throw new ConflictException('You have already claimed this. Ask at the desk if something changed.');
      await this.tell(manager, organizationId, libraryId, item.logged_by_user_id, 'FOUND_ITEM_CLAIMED', `found-claim:${itemId}:${userId}`,
        'Someone claimed a found item', `A reader says "${item.description}" is theirs. Check their description in Lost and found.`);
    });
  }

  async withdraw(organizationId: string, libraryId: string, userId: string, itemId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [, removed] = await db.query(
      `DELETE FROM "found_item_claims" c USING "found_items" i
       WHERE i."item_id" = c."item_id" AND i."library_id" = $1 AND c."item_id" = $2 AND c."claimant_user_id" = $3 AND c."status" = 'OPEN'`,
      [libraryId, itemId, userId],
    );
    if (!removed) throw new NotFoundException('There is no open claim of yours on this.');
  }

  async decline(organizationId: string, libraryId: string, staffUserId: string, itemId: string, claimantId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const item = await this.lock(manager, libraryId, itemId);
      await this.settle(manager, itemId, claimantId, 'DECLINED');
      await this.log(manager, organizationId, libraryId, staffUserId, 'FOUND_ITEM_CLAIM_DECLINED', itemId, { claimantUserId: claimantId });
      await this.tellDeclined(manager, organizationId, libraryId, claimantId, item);
    });
  }

  /** Handed over: to someone who claimed it here, or (null) to someone who came to the desk. */
  async markReturned(organizationId: string, libraryId: string, staffUserId: string, itemId: string, claimantId: string | null) {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const item = await this.lock(manager, libraryId, itemId);
      if (claimantId) {
        await this.settle(manager, itemId, claimantId, 'ACCEPTED');
        await this.tell(manager, organizationId, libraryId, claimantId, 'FOUND_ITEM_RETURNED', `found-returned:${itemId}`,
          'Your lost item was handed over', `"${item.description}" was marked as returned to you. If you don't have it, tell the desk.`);
      }
      await this.close(manager, organizationId, libraryId, staffUserId, item, 'RETURNED', { returnedToUserId: claimantId });
    });
  }

  /** Given away or thrown away after nobody came for it. */
  async dispose(organizationId: string, libraryId: string, staffUserId: string, itemId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const item = await this.lock(manager, libraryId, itemId);
      const [open] = await manager.query(`SELECT 1 FROM "found_item_claims" WHERE "item_id" = $1 AND "status" = 'OPEN' LIMIT 1`, [itemId]);
      if (open) throw new ConflictException('Someone has claimed this. Answer the claim first.');
      await this.close(manager, organizationId, libraryId, staffUserId, item, 'DISPOSED', {});
    });
  }

  private async close(
    manager: EntityManager, organizationId: string, libraryId: string, staffUserId: string, item: any, status: string, details: object,
  ) {
    await manager.query(`UPDATE "found_items" SET "status" = $2, "closed_at" = NOW() WHERE "item_id" = $1`, [item.item_id, status]);
    const [others] = await manager.query(
      `UPDATE "found_item_claims" SET "status" = 'DECLINED' WHERE "item_id" = $1 AND "status" = 'OPEN' RETURNING "claimant_user_id"`,
      [item.item_id],
    );
    for (const other of others) await this.tellDeclined(manager, organizationId, libraryId, other.claimant_user_id, item);
    await this.log(manager, organizationId, libraryId, staffUserId, `FOUND_ITEM_${status}`, item.item_id, { ...details });
  }

  private async settle(manager: EntityManager, itemId: string, claimantId: string, status: 'ACCEPTED' | 'DECLINED') {
    const [, changed] = await manager.query(
      `UPDATE "found_item_claims" SET "status" = $3 WHERE "item_id" = $1 AND "claimant_user_id" = $2 AND "status" = 'OPEN'`,
      [itemId, claimantId, status],
    );
    if (!changed) throw new NotFoundException('That claim was withdrawn or already answered.');
  }

  /** The item, held until the transaction ends; only while it is still waiting for its owner. */
  private async lock(manager: EntityManager, libraryId: string, itemId: string) {
    const [item] = await manager.query(`SELECT * FROM "found_items" WHERE "library_id" = $1 AND "item_id" = $2 FOR UPDATE`, [libraryId, itemId]);
    if (!item) throw new NotFoundException('That item is no longer listed.');
    if (item.status !== 'FOUND') throw new ConflictException('This item has already left the library.');
    return item;
  }

  private tellDeclined(manager: EntityManager, organizationId: string, libraryId: string, userId: string, item: any) {
    return this.tell(manager, organizationId, libraryId, userId, 'FOUND_ITEM_DECLINED', `found-declined:${item.item_id}:${userId}`,
      'About the item you claimed', `The library couldn't match your claim to "${item.description}". Ask at the desk if you think it is yours.`);
  }

  private async tell(
    manager: EntityManager, organizationId: string, libraryId: string, userId: string, eventType: string, dedupeKey: string, title: string, body: string,
  ) {
    await this.notificationsService.createNotification(organizationId, { userId, libraryId, eventType, title, body, dedupeKey }, manager);
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, entityId: string,
    newValue: Record<string, unknown>,
  ) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'FOUND_ITEM', entityId, newValue }, manager);
  }
}
