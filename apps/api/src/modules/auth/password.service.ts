import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { closeAllSessions, closeOtherSessions } from '../../common/auth/sessions';
import { EmailService } from '../email/email.service';

const LINK_MINUTES = 60;
/** However many computers ask, one mailbox gets no more than this many working links at a time. */
const MAX_OPEN_LINKS = 3;

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, 10);

/** Changing a known password, and replacing a forgotten one through an emailed link. */
@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(
    private readonly controlPlane: DataSource,
    private readonly config: ConfigService,
    private readonly email: EmailService,
  ) {}

  get canEmail(): boolean {
    return this.email.configured;
  }

  /** For someone who has just proved who they are. Their other devices are signed out. */
  async change(user: { userId: string; sessionId: string }, password: string): Promise<void> {
    const hash = await hashPassword(password);
    await this.controlPlane.transaction(async (manager) => {
      await this.store(manager, user.userId, hash);
      await closeOtherSessions(manager, user.sessionId, user.userId);
    });
  }

  /** Emails a link if the address has an account. Which it was is only for the server to know. */
  async sendLink(email: string): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    await this.controlPlane.query(`DELETE FROM "password_resets" WHERE "expires_at" < NOW()`);
    const rows = await this.controlPlane.query(
      `INSERT INTO "password_resets" ("token_hash", "user_id", "expires_at")
       SELECT $1, u."user_id", NOW() + make_interval(mins => $3) FROM "users" u
       WHERE u."email" = $2 AND u."status" = 'ACTIVE'
         AND (SELECT COUNT(*) FROM "password_resets" r WHERE r."user_id" = u."user_id") < $4
       RETURNING "user_id"`,
      [hashToken(token), email, LINK_MINUTES, MAX_OPEN_LINKS],
    );
    if (rows.length === 0) return;
    try {
      // After the #, so the token never reaches a server's or proxy's log when the link is opened.
      const link = new URL(`/reset-password#${token}`, this.config.get<string>('CORS_ORIGIN', 'http://localhost:5173'));
      await this.email.send({
        to: [email],
        subject: 'Choose a new password',
        text: [
          'Someone asked to replace the password of your Library Platform account. If it was you, open this link to choose a new one:',
          link.href,
          'The link works once, for an hour. All your devices will be signed out.',
          "If it wasn't you, ignore this email. Your password stays as it is.",
        ].join('\n\n'),
      });
    } catch (err) {
      // A link nobody received must not count towards the limit.
      await this.controlPlane.query(`DELETE FROM "password_resets" WHERE "token_hash" = $1`, [hashToken(token)]);
      this.logger.error(`The password link for account ${rows[0].user_id} couldn't be sent: ${(err as Error).message}`);
    }
  }

  /** Uses up the link and signs out every device. Two-step sign-in stays on, and nobody is signed in by this. */
  async reset(token: string, password: string): Promise<void> {
    const hash = await hashPassword(password);
    await this.controlPlane.transaction(async (manager) => {
      // Deleting it is what makes it single-use, also for two requests at the same moment.
      const [[link]] = await manager.query(
        `DELETE FROM "password_resets" r USING "users" u
         WHERE r."token_hash" = $1 AND r."expires_at" > NOW() AND u."user_id" = r."user_id" AND u."status" = 'ACTIVE'
         RETURNING r."user_id"`,
        [hashToken(token)],
      );
      if (!link) throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
      await this.store(manager, link.user_id, hash);
      await closeAllSessions(manager, link.user_id);
    });
  }

  private async store(manager: EntityManager, userId: string, hash: string): Promise<void> {
    await manager.query(`UPDATE "users" SET "password_hash" = $2, "updated_at" = NOW() WHERE "user_id" = $1`, [userId, hash]);
    // Links sent before this must not be able to replace the new password.
    await manager.query(`DELETE FROM "password_resets" WHERE "user_id" = $1`, [userId]);
  }
}
