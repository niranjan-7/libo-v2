import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { FeedbackDto, StaffFeedbackDto } from '@library/contracts';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const FEEDBACK = `f."feedback_id" AS "feedbackId", f."body", f."status" = 'DONE' AS "done", f."reply", f."created_at" AS "sentAt"`;

/** The suggestion box: readers write to their library, by name or not. */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** An anonymous one keeps only the day: the exact time could be matched with who was signed in. */
  async send(organizationId: string, libraryId: string, senderId: string | null, body: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.query(
      `INSERT INTO "feedback_messages" ("library_id", "sender_user_id", "body", "created_at")
       VALUES ($1, $2, $3, CASE WHEN $2::uuid IS NULL THEN date_trunc('day', NOW()) ELSE NOW() END)`,
      [libraryId, senderId, body],
    );
  }

  async mine(organizationId: string, libraryId: string, userId: string): Promise<FeedbackDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${FEEDBACK} FROM "feedback_messages" f WHERE f."library_id" = $1 AND f."sender_user_id" = $2 ORDER BY f."created_at" DESC LIMIT 50`,
      [libraryId, userId],
    );
  }

  async list(organizationId: string, libraryId: string): Promise<StaffFeedbackDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${FEEDBACK}, CASE WHEN f."sender_user_id" IS NOT NULL THEN COALESCE(p."display_name", 'Reader') END AS "senderName",
              f."sender_user_id" IS NOT NULL AND f."reply" IS NULL AS "canReply"
       FROM "feedback_messages" f LEFT JOIN "reader_profiles" p ON p."user_id" = f."sender_user_id"
       WHERE f."library_id" = $1 ORDER BY f."status" = 'OPEN' DESC, f."created_at" DESC LIMIT 200`,
      [libraryId],
    );
  }

  /** Once, so what the reader was told stays what it was. Also marks it done. */
  async reply(organizationId: string, libraryId: string, staffUserId: string, feedbackId: string, reply: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const [message] = await manager.query(`SELECT * FROM "feedback_messages" WHERE "library_id" = $1 AND "feedback_id" = $2 FOR UPDATE`, [
        libraryId,
        feedbackId,
      ]);
      if (!message) throw new NotFoundException('That message is gone.');
      if (!message.sender_user_id) throw new ConflictException("This was sent anonymously, so it can't be answered.");
      if (message.reply) throw new ConflictException('This has already been answered.');
      await manager.query(
        `UPDATE "feedback_messages" SET "reply" = $2, "replied_by_user_id" = $3, "replied_at" = NOW(), "status" = 'DONE' WHERE "feedback_id" = $1`,
        [feedbackId, reply, staffUserId],
      );
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId: message.sender_user_id,
          libraryId,
          eventType: 'FEEDBACK_ANSWERED',
          title: 'The library answered your message',
          body: reply.length > 300 ? `${reply.slice(0, 297)}...` : reply,
          dedupeKey: `feedback-reply:${feedbackId}`,
        },
        manager,
      );
    });
  }

  async setDone(organizationId: string, libraryId: string, feedbackId: string, done: boolean): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [, changed] = await db.query(`UPDATE "feedback_messages" SET "status" = $3 WHERE "library_id" = $1 AND "feedback_id" = $2`, [
      libraryId,
      feedbackId,
      done ? 'DONE' : 'OPEN',
    ]);
    if (!changed) throw new NotFoundException('That message is gone.');
  }
}
