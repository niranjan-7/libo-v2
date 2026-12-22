import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { FirstSignInInfo, MemberImportResponse, MemberImportRowResult, WaitingMemberDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { normalizeCardNumber } from '../library-card/library-card.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { MemberImportDto, MemberImportRowDto } from './members.dto';

const LINK_DAYS = 30;
/** Not the hash of anything, so no password fits until the person chooses one. */
const NO_PASSWORD = '!';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Something wrong with one row, in words for the person importing. */
class RowProblem extends Error {}

/**
 * Members a library adds itself. A new person gets an account in the state INVITED: they can borrow at
 * the desk at once, and sign in after choosing a password through their own link. Links are kept
 * (hashed) as invitations.
 */
@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);

  constructor(
    private readonly controlPlane: DataSource,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async import(organizationId: string, libraryId: string, staffUserId: string, dto: MemberImportDto): Promise<MemberImportResponse> {
    const results: MemberImportRowResult[] = [];
    const seen = new Set<string>();
    for (const [index, row] of dto.rows.entries()) {
      const at = { row: index + 1 };
      try {
        if (seen.has(row.email)) throw new RowProblem('This email address is in the list twice.');
        seen.add(row.email);
        results.push({ ...at, ...(await this.importRow(organizationId, libraryId, staffUserId, row)) });
      } catch (err: any) {
        if (!(err instanceof RowProblem)) this.logger.error(`Member import, row ${at.row}: ${err.message}`);
        results.push({ ...at, status: 'error', message: err instanceof RowProblem ? err.message : "This row couldn't be saved. Try it again." });
      }
    }
    const emailing = dto.sendEmails && this.email.configured && results.some((r) => r.token);
    if (emailing) void this.sendLinks(organizationId, libraryId, dto.rows, results);
    return { results, emailing };
  }

  private async importRow(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    row: MemberImportRowDto,
  ): Promise<Omit<MemberImportRowResult, 'row'>> {
    const cardNumber = row.cardNumber ? normalizeCardNumber(row.cardNumber) : null;
    if (row.cardNumber && !cardNumber) {
      throw new RowProblem('Card numbers have 4 to 20 letters, digits or dashes.');
    }
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.controlPlane.transaction(async (manager) => {
      const [user] = await manager.query(
        `SELECT u."user_id", u."status", m."status" AS "membership" FROM "users" u
         LEFT JOIN "org_memberships" m ON m."user_id" = u."user_id" AND m."organization_id" = $2
         WHERE u."email" = $1 FOR UPDATE OF u`,
        [row.email, organizationId],
      );
      if (user?.membership && user.membership !== 'ACTIVE') throw new RowProblem('This person is suspended. Change that under Members.');
      // Someone with their own account decides for themselves whether to join.
      if (user && user.status !== 'INVITED' && !user.membership) {
        return { status: 'invited', token: await this.link(manager, organizationId, libraryId, row.email) };
      }

      // Whoever gets a link can open the account, so never one another organization made.
      if (user && !user.membership) {
        throw new RowProblem('Another library made an account for this person, who has not opened it yet. Ask them to do that first.');
      }

      let userId: string | undefined = user?.user_id;
      if (!userId) {
        const [created] = await manager.query(
          `INSERT INTO "users" ("email", "display_name", "password_hash", "status") VALUES ($1, $2, $3, 'INVITED') RETURNING "user_id"`,
          [row.email, row.name, NO_PASSWORD],
        );
        userId = created.user_id as string;
      }
      await manager.query(
        `INSERT INTO "org_memberships" ("organization_id", "user_id", "role", "status") VALUES ($1, $2, 'MEMBER', 'ACTIVE') ON CONFLICT DO NOTHING`,
        [organizationId, userId],
      );
      const joined = await db.transaction((tenant) => this.join(tenant, organizationId, libraryId, staffUserId, userId!, row.name, cardNumber));
      if (!joined) return { status: 'already_member' };
      const waiting = !user || user.status === 'INVITED';
      return {
        status: 'added',
        cardNumber: joined,
        ...(waiting ? { token: await this.link(manager, organizationId, libraryId, row.email) } : {}),
      };
    });
  }

  /** Returns the new member's card number, or null if they already were one. */
  private async join(
    manager: EntityManager,
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    userId: string,
    name: string,
    cardNumber: string | null,
  ): Promise<string | null> {
    const [existing] = await manager.query(
      `SELECT "status" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2 FOR UPDATE`,
      [libraryId, userId],
    );
    if (existing?.status === 'ACTIVE') return null;
    if (existing) throw new RowProblem('This person is suspended. Change that under Members.');
    if (cardNumber) {
      const [taken] = await manager.query(`SELECT 1 FROM "library_memberships" WHERE "card_number" = $1`, [cardNumber]);
      if (taken) throw new RowProblem(`Card ${cardNumber} already belongs to someone else.`);
    }
    // A name the person has already chosen for themselves stays.
    await manager.query(`INSERT INTO "reader_profiles" ("user_id", "display_name") VALUES ($1, $2) ON CONFLICT ("user_id") DO NOTHING`, [
      userId,
      name,
    ]);
    const [member] = await manager.query(
      `INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status", "card_number")
       VALUES ($1, $2, 'READER', 'ACTIVE', COALESCE($3, generate_library_card_number())) RETURNING "card_number"`,
      [libraryId, userId, cardNumber],
    );
    await this.auditService.log(
      organizationId,
      { libraryId, actorUserId: staffUserId, action: 'MEMBER_IMPORTED', entityType: 'LIBRARY_MEMBERSHIP', entityId: userId },
      manager,
    );
    return member.card_number;
  }

  /** A new link for one address; older ones for it from this organization stop working. */
  private async link(manager: EntityManager, organizationId: string, libraryId: string, email: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await manager.query(
      `UPDATE "org_invitations" SET "expires_at" = NOW()
       WHERE "organization_id" = $1 AND "email" = $2 AND "proposed_role" = 'MEMBER' AND "accepted_at" IS NULL AND "expires_at" > NOW()`,
      [organizationId, email],
    );
    await manager.query(
      `INSERT INTO "org_invitations" ("organization_id", "email", "proposed_role", "target_library_id", "token_hash", "expires_at")
       VALUES ($1, $2, 'MEMBER', $3, $4, NOW() + make_interval(days => ${LINK_DAYS}))`,
      [organizationId, email, libraryId, hash(token)],
    );
    return token;
  }

  async waiting(organizationId: string, libraryId: string): Promise<WaitingMemberDto[]> {
    const invited = await this.controlPlane.query(
      `SELECT u."user_id", u."email" FROM "users" u JOIN "org_memberships" m ON m."user_id" = u."user_id"
       WHERE m."organization_id" = $1 AND u."status" = 'INVITED'`,
      [organizationId],
    );
    if (invited.length === 0) return [];
    const emails = new Map<string, string>(invited.map((u: any) => [u.user_id, u.email]));
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await db.query(
      `SELECT m."user_id" AS "userId", p."display_name" AS "name", m."card_number" AS "cardNumber", m."joined_at" AS "addedAt"
       FROM "library_memberships" m JOIN "reader_profiles" p USING ("user_id")
       WHERE m."library_id" = $1 AND m."status" = 'ACTIVE' AND m."user_id" = ANY($2::uuid[]) ORDER BY p."display_name"`,
      [libraryId, [...emails.keys()]],
    );
    return rows.map((r: any) => ({ ...r, email: emails.get(r.userId) }));
  }

  async renewLink(organizationId: string, libraryId: string, userId: string): Promise<{ token: string }> {
    const member = (await this.waiting(organizationId, libraryId)).find((m) => m.userId === userId);
    if (!member) throw new NotFoundException('This person has already signed in, or is not a member here.');
    return { token: await this.controlPlane.transaction((m) => this.link(m, organizationId, libraryId, member.email)) };
  }

  /** For a card a parent looked after: an address, and a link to choose a password with. */
  async giveSignIn(organizationId: string, libraryId: string, userId: string, email: string): Promise<{ token: string }> {
    return this.controlPlane.transaction(async (manager) => {
      const [taken] = await manager.query(`SELECT 1 FROM "users" WHERE "email" = $1`, [email]);
      if (taken) throw new ConflictException('Someone already uses this email address.');
      const [, changed] = await manager.query(
        `UPDATE "users" SET "email" = $2, "status" = 'INVITED', "updated_at" = NOW() WHERE "user_id" = $1 AND "status" = 'MANAGED'`,
        [userId, email],
      );
      if (!changed) throw new ConflictException('This person already has their own sign-in.');
      return { token: await this.link(manager, organizationId, libraryId, email) };
    });
  }

  async firstSignInInfo(token: string): Promise<FirstSignInInfo> {
    const { name, email } = await this.invitee(this.controlPlane.manager, token);
    return { name, email };
  }

  /** The person chooses their password; the link then stops working. */
  async firstSignIn(token: string, password: string): Promise<{ email: string }> {
    const passwordHash = await bcrypt.hash(password, 10);
    return this.controlPlane.transaction(async (manager) => {
      const { userId, invitationId, email } = await this.invitee(manager, token, 'FOR UPDATE OF u');
      await manager.query(`UPDATE "users" SET "password_hash" = $2, "status" = 'ACTIVE', "updated_at" = NOW() WHERE "user_id" = $1`, [
        userId,
        passwordHash,
      ]);
      await manager.query(`UPDATE "org_invitations" SET "accepted_at" = NOW() WHERE "invitation_id" = $1`, [invitationId]);
      return { email };
    });
  }

  private async invitee(manager: EntityManager, token: string, lock = '') {
    const [row] = await manager.query(
      `SELECT u."user_id" AS "userId", u."email", u."display_name" AS "name", i."invitation_id" AS "invitationId"
       FROM "org_invitations" i JOIN "users" u ON u."email" = i."email" AND u."status" = 'INVITED'
       WHERE i."token_hash" = $1 AND EXISTS (
           SELECT 1 FROM "org_memberships" m WHERE m."user_id" = u."user_id" AND m."organization_id" = i."organization_id")
         AND i."accepted_at" IS NULL AND i."expires_at" > NOW() ${lock}`,
      [hash(token)],
    );
    if (!row) throw new ConflictException('This link has been used or is too old. Ask your library for a new one, or sign in.');
    return row as { userId: string; email: string; name: string; invitationId: string };
  }

  /** After the answer has gone out: a list can be long and a mail server slow. */
  private async sendLinks(organizationId: string, libraryId: string, rows: MemberImportRowDto[], results: MemberImportRowResult[]) {
    const site = this.config.get<string>('CORS_ORIGIN', 'http://localhost:5173').replace(/\/$/, '');
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [library] = await db.query(`SELECT "name" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    let failed = 0;
    for (const { row, status, token } of results) {
      if (!token) continue;
      const { name, email } = rows[row - 1];
      const text =
        status === 'added'
          ? `${library.name} has made you a member. Choose a password to see your loans and holds online:\n\n${site}/welcome#${token}`
          : `${library.name} would like to add you as a member. Sign in with your account and accept here:\n\n${site}/?invite=${token}`;
      try {
        await this.email.send({
          to: [email],
          subject: `Your membership at ${library.name}`,
          text: `Hello ${name},\n\n${text}\n\nThe link is only for you and works for ${LINK_DAYS} days. If you weren't expecting this, you can ignore it.`,
        });
      } catch (err: any) {
        failed++;
        this.logger.warn(`A membership email could not be sent: ${err.message}`);
      }
    }
    if (failed) this.logger.warn(`${failed} membership emails were not sent. Staff can make new links under Members.`);
  }
}
