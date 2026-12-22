import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { FamilyChildDto, FamilyDto, FineStatus, LoanStatus, MAX_CHILDREN, MemberFamilyDto, ReservationStatus } from '@library/contracts';
import { childPlaceholderEmail } from '../../common/placeholder-email';
import { AccountService } from '../account/account.service';
import { AuditService } from '../audit/audit.service';
import { LoansService } from '../circulation/loans.service';
import { ReservationsService } from '../circulation/reservations.service';
import { FinesService } from '../fines/fines.service';
import { LibraryCardService, normalizeCardNumber } from '../library-card/library-card.service';
import { MembersService } from '../members/members.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { WalletService } from '../wallet/wallet.service';
import { ADULT_AGE, familyOf, hasGuardian, linkHolds, Person, requireSelfOrChild } from './family-rules';
import { AddChildDto, ChildLimitsDto, LinkGuardianDto } from './family.dto';

const OUT: string[] = [LoanStatus.ACTIVE, LoanStatus.OVERDUE];
const OPEN_HOLD: string[] = [ReservationStatus.WAITLISTED, ReservationStatus.ALLOCATED, ReservationStatus.READY_FOR_PICKUP];
const UNPAID: string[] = [FineStatus.UNPAID, FineStatus.PARTIALLY_PAID];

interface LinkRow extends Pick<FamilyChildDto, 'userId' | 'name' | 'ownSignIn' | 'adultOn' | 'adult' | 'maxLoans' | 'childrenOnly'> {
  hasCard: boolean;
}

/**
 * Parents and the cards of their children. A child added by a parent has an account in the state MANAGED:
 * no email and no way to sign in, so only the parent and the desk can use the card. The parent agrees on
 * the child's behalf (India's Digital Personal Data Protection Act asks for that under 18), and of the
 * date of birth only the day the child turns 18 is kept. From that day the link no longer counts.
 */
@Injectable()
export class FamilyService {
  constructor(
    private readonly controlPlane: DataSource,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly cards: LibraryCardService,
    private readonly loans: LoansService,
    private readonly reservations: ReservationsService,
    private readonly fines: FinesService,
    private readonly wallets: WalletService,
    private readonly accounts: AccountService,
    private readonly members: MembersService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async family(organizationId: string, libraryId: string, userId: string): Promise<FamilyDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [guardian] = await db.query(
      `SELECT p."display_name" AS "name" FROM "family_links" f JOIN "reader_profiles" p ON p."user_id" = f."guardian_user_id"
       WHERE f."child_user_id" = $1 AND ${linkHolds('f')}`,
      [userId],
    );
    const links: LinkRow[] = await db.query(
      `SELECT f."child_user_id" AS "userId", p."display_name" AS "name", f."own_sign_in" AS "ownSignIn", f."adult_on"::text AS "adultOn",
              NOT (${linkHolds('f')}) AS "adult", f."max_loans" AS "maxLoans", f."children_only" AS "childrenOnly",
              EXISTS (SELECT 1 FROM "library_memberships" m
                      WHERE m."user_id" = f."child_user_id" AND m."library_id" = $2 AND m."status" = 'ACTIVE') AS "hasCard"
       FROM "family_links" f JOIN "reader_profiles" p ON p."user_id" = f."child_user_id"
       WHERE f."guardian_user_id" = $1 ORDER BY f."consent_at"`,
      [userId, libraryId],
    );
    const { balance, currencyCode } = await this.wallets.getWallet(organizationId, libraryId, userId);
    return {
      allowed: !guardian,
      guardianName: guardian?.name ?? null,
      wallet: { balance, currencyCode },
      children: await Promise.all(links.map((link) => this.child(organizationId, libraryId, link))),
    };
  }

  async people(organizationId: string, libraryId: string, userId: string): Promise<Person[]> {
    return familyOf(await this.tenantConnectionService.getTenantConnection(organizationId), libraryId, userId);
  }

  private async child(organizationId: string, libraryId: string, { hasCard, ...link }: LinkRow): Promise<FamilyChildDto> {
    if (!hasCard || link.adult) return { ...link, card: null, loans: [], holds: [], fines: [] };
    const query = { readerUserId: link.userId, limit: 100, offset: 0 };
    const [card, loans, holds, fines] = await Promise.all([
      this.cards.getMyCard(organizationId, libraryId, link.userId),
      this.loans.getLoans(organizationId, libraryId, query),
      this.reservations.getReservations(organizationId, libraryId, query),
      this.fines.getFines(organizationId, libraryId, query),
    ]);
    return {
      ...link,
      card,
      loans: loans.items.filter((l) => OUT.includes(l.status)),
      holds: holds.items.filter((h) => OPEN_HOLD.includes(h.status)),
      fines: fines.items.filter((f) => UNPAID.includes(f.status)),
    };
  }

  async addChild(organizationId: string, libraryId: string, guardianId: string, dto: AddChildDto): Promise<{ userId: string }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const childId = randomUUID();
    await this.controlPlane.transaction(async (shared) => {
      await shared.query(
        `INSERT INTO "users" ("user_id", "email", "display_name", "password_hash", "status") VALUES ($1, $2, $3, '!', 'MANAGED')`,
        [childId, childPlaceholderEmail(childId), dto.name],
      );
      await shared.query(`INSERT INTO "org_memberships" ("organization_id", "user_id", "role", "status") VALUES ($1, $2, 'MEMBER', 'ACTIVE')`, [
        organizationId,
        childId,
      ]);
      await db.transaction(async (manager) => {
        await this.mayBeGuardian(manager, libraryId, guardianId);
        await manager.query(`INSERT INTO "reader_profiles" ("user_id", "display_name") VALUES ($1, $2)`, [childId, dto.name]);
        await this.giveCard(manager, libraryId, childId);
        await this.link(manager, { childId, guardianId, dateOfBirth: dto.dateOfBirth, ownSignIn: false, linkedBy: guardianId, limits: dto });
        await this.log(manager, organizationId, libraryId, guardianId, 'CHILD_ADDED', childId, { consent: true });
      });
    });
    return { userId: childId };
  }

  async saveLimits(organizationId: string, libraryId: string, guardianId: string, childId: string, dto: ChildLimitsDto): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.requireLink(manager, guardianId, childId);
      await manager.query(`UPDATE "family_links" SET "max_loans" = $2, "children_only" = $3 WHERE "child_user_id" = $1`, [
        childId,
        dto.maxLoans,
        dto.childrenOnly,
      ]);
      await this.log(manager, organizationId, libraryId, guardianId, 'CHILD_LIMITS_CHANGED', childId, { ...dto });
    });
  }

  /** A card at this branch, for a child who has one at another; or a new number after losing it. */
  async newCard(organizationId: string, libraryId: string, guardianId: string, childId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const has = await db.transaction(async (manager) => {
      await this.requireLink(manager, guardianId, childId);
      const [card] = await manager.query(`SELECT "status" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [
        libraryId,
        childId,
      ]);
      if (card && card.status !== 'ACTIVE') throw new ConflictException('This card is suspended. Please ask the library.');
      if (card) return true;
      await this.requireMember(manager, libraryId, guardianId);
      await this.giveCard(manager, libraryId, childId);
      await this.log(manager, organizationId, libraryId, guardianId, 'CHILD_CARD_ADDED', childId, {});
      return false;
    });
    if (has) await this.cards.reissueMyCard(organizationId, libraryId, childId);
  }

  async renew(organizationId: string, libraryId: string, guardianId: string, childId: string, loanId: string) {
    await this.requireChild(organizationId, libraryId, guardianId, childId);
    return this.loans.extendLoan(organizationId, libraryId, guardianId, loanId, { forReader: childId });
  }

  async placeHold(organizationId: string, libraryId: string, guardianId: string, childId: string, editionId: string) {
    await this.requireChild(organizationId, libraryId, guardianId, childId);
    return this.reservations.createReservation(organizationId, libraryId, guardianId, { editionId, readerUserId: childId });
  }

  async cancelHold(organizationId: string, libraryId: string, guardianId: string, childId: string, reservationId: string) {
    await this.requireChild(organizationId, libraryId, guardianId, childId);
    return this.reservations.cancelReservation(organizationId, libraryId, guardianId, reservationId, childId);
  }

  /** From the parent's own wallet */
  async payFine(organizationId: string, libraryId: string, guardianId: string, childId: string, fineId: string) {
    await this.requireChild(organizationId, libraryId, guardianId, childId);
    return this.fines.payFine(organizationId, libraryId, guardianId, fineId, {}, childId);
  }

  async childsData(organizationId: string, guardianId: string, childId: string) {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const { ownSignIn } = await this.requireLink(db, guardianId, childId);
    if (ownSignIn) throw new BadRequestException('They can download their own data under Settings.');
    return this.accounts.export(childId);
  }

  /** Deletes a card only the parent can use; someone with their own sign-in is only unlinked. */
  async remove(organizationId: string, libraryId: string, guardianId: string, childId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [link] = await db.query(
      `SELECT "own_sign_in" AS "ownSignIn", ${linkHolds('f')} AS "holds" FROM "family_links" f WHERE "guardian_user_id" = $1 AND "child_user_id" = $2`,
      [guardianId, childId],
    );
    if (!link) throw new NotFoundException("This isn't one of your children's cards.");
    if (link.holds && !link.ownSignIn) await this.accounts.delete(childId, guardianId);
    else await db.query(`DELETE FROM "family_links" WHERE "child_user_id" = $1`, [childId]);
    await this.log(db.manager, organizationId, libraryId, guardianId, 'CHILD_REMOVED', childId, { deleted: link.holds && !link.ownSignIn });
  }

  // ---- For staff who look after members ----

  async ofMember(organizationId: string, libraryId: string, userId: string): Promise<MemberFamilyDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await this.requireMember(db, libraryId, userId);
    const [user] = await this.controlPlane.query(`SELECT "status" FROM "users" WHERE "user_id" = $1`, [userId]);
    const [guardian] = await db.query(
      `SELECT f."guardian_user_id" AS "userId", p."display_name" AS "name", f."adult_on"::text AS "adultOn"
       FROM "family_links" f JOIN "reader_profiles" p ON p."user_id" = f."guardian_user_id" WHERE f."child_user_id" = $1 AND ${linkHolds('f')}`,
      [userId],
    );
    const children = await db.query(
      `SELECT f."child_user_id" AS "userId", p."display_name" AS "name"
       FROM "family_links" f JOIN "reader_profiles" p ON p."user_id" = f."child_user_id" WHERE f."guardian_user_id" = $1 AND ${linkHolds('f')}
       ORDER BY p."display_name"`,
      [userId],
    );
    return { managed: user?.status === 'MANAGED', guardian: guardian ?? null, children };
  }

  /** Puts a card the child already has under a parent's account, with the parent agreeing at the desk. */
  async linkGuardian(organizationId: string, libraryId: string, staffUserId: string, childId: string, dto: LinkGuardianDto): Promise<void> {
    const [child] = await this.controlPlane.query(
      `SELECT u."status", m."role" FROM "users" u JOIN "org_memberships" m USING ("user_id") WHERE u."user_id" = $1 AND m."organization_id" = $2`,
      [childId, organizationId],
    );
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const member = await this.requireMember(manager, libraryId, childId);
      if (child?.role !== 'MEMBER' || member.role !== 'READER' || member.custom_role_id) {
        throw new BadRequestException("Someone who works here can't be linked as a child.");
      }
      const card = normalizeCardNumber(dto.guardianCardNumber);
      const [guardian] = await manager.query(
        `SELECT m."user_id" AS "id", p."display_name" AS "name" FROM "library_memberships" m JOIN "reader_profiles" p USING ("user_id")
         WHERE m."library_id" = $1 AND m."card_number" = $2 AND m."status" = 'ACTIVE'`,
        [libraryId, card],
      );
      if (!guardian) throw new NotFoundException('No member of this library has that card number.');
      if (guardian.id === childId) throw new BadRequestException("That is the child's own card. Use the parent's.");
      await this.mayBeGuardian(manager, libraryId, guardian.id);
      const [own] = await manager.query(`SELECT 1 FROM "family_links" f WHERE "guardian_user_id" = $1 AND ${linkHolds('f')}`, [childId]);
      if (own) throw new BadRequestException("This person looks after children's cards, so they can't be linked as a child.");

      await this.link(manager, {
        childId,
        guardianId: guardian.id,
        dateOfBirth: dto.dateOfBirth,
        ownSignIn: child.status !== 'MANAGED',
        linkedBy: staffUserId,
        limits: { maxLoans: null, childrenOnly: false },
      });
      // What was public goes, and doesn't come back by itself later.
      await manager.query(`UPDATE "reader_public_profiles" SET "visible" = FALSE WHERE "user_id" = $1`, [childId]);
      await manager.query(`UPDATE "challenge_entries" SET "show_name" = FALSE WHERE "user_id" = $1`, [childId]);
      await this.log(manager, organizationId, libraryId, staffUserId, 'CHILD_LINKED', childId, { guardianId: guardian.id, consent: true });

      const [{ name: childName }] = await manager.query(`SELECT "display_name" AS "name" FROM "reader_profiles" WHERE "user_id" = $1`, [childId]);
      const tell = (userId: string, title: string, body: string) =>
        this.notificationsService.createNotification(
          organizationId,
          { userId, libraryId, eventType: 'FAMILY_LINKED', title, body, dedupeKey: `family-linked:${userId}:${randomUUID()}`, payload: {} },
          manager,
        );
      await tell(guardian.id, `You now look after ${childName}'s card`, 'You can see loans, holds and fines, renew books and set limits under Family.');
      if (child.status !== 'MANAGED') {
        await tell(childId, `${guardian.name} now looks after your card`, 'They can see your loans, holds and fines, and set limits. Ask the library if this is a mistake.');
      }
    });
  }

  async unlinkGuardian(organizationId: string, libraryId: string, staffUserId: string, childId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.requireMember(manager, libraryId, childId);
      const [, removed] = await manager.query(`DELETE FROM "family_links" WHERE "child_user_id" = $1`, [childId]);
      if (!removed) throw new NotFoundException('This card is not linked to a parent.');
      await this.log(manager, organizationId, libraryId, staffUserId, 'CHILD_UNLINKED', childId, {});
    });
  }

  /** An email and a first sign-in link of their own. Until they are 18, the parent keeps seeing the card. */
  async giveOwnSignIn(organizationId: string, libraryId: string, staffUserId: string, userId: string, email: string): Promise<{ token: string }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await this.requireMember(db, libraryId, userId);
    const result = await this.members.giveSignIn(organizationId, libraryId, userId, email);
    await db.query(`UPDATE "family_links" SET "own_sign_in" = TRUE WHERE "child_user_id" = $1`, [userId]);
    await this.log(db.manager, organizationId, libraryId, staffUserId, 'CHILD_SIGN_IN_GIVEN', userId, {});
    return result;
  }

  // ----

  private async requireChild(organizationId: string, libraryId: string, guardianId: string, childId: string) {
    if (guardianId === childId) throw new NotFoundException("This isn't one of your children's cards.");
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await requireSelfOrChild(db, libraryId, guardianId, childId);
  }

  private async requireLink(db: DataSource | EntityManager, guardianId: string, childId: string): Promise<{ ownSignIn: boolean }> {
    const [link] = await db.query(
      `SELECT "own_sign_in" AS "ownSignIn" FROM "family_links" f WHERE "guardian_user_id" = $1 AND "child_user_id" = $2 AND ${linkHolds('f')}`,
      [guardianId, childId],
    );
    if (!link) throw new NotFoundException("This isn't one of your children's cards.");
    return link;
  }

  private async requireMember(db: DataSource | EntityManager, libraryId: string, userId: string) {
    const [member] = await db.query(
      `SELECT "role", "custom_role_id" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2 AND "status" = 'ACTIVE'`,
      [libraryId, userId],
    );
    if (!member) throw new NotFoundException('This person has no card at this library.');
    return member as { role: string; custom_role_id: string | null };
  }

  /** Also makes a parent's requests wait for each other, so the most cards they may have is kept to. */
  private async mayBeGuardian(manager: EntityManager, libraryId: string, guardianId: string) {
    await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`family:${guardianId}`]);
    await this.requireMember(manager, libraryId, guardianId);
    if (await hasGuardian(manager, guardianId)) throw new BadRequestException("A child's card can't look after other cards.");
    const [{ count }] = await manager.query(`SELECT COUNT(*)::int AS "count" FROM "family_links" f WHERE "guardian_user_id" = $1 AND ${linkHolds('f')}`, [
      guardianId,
    ]);
    if (count >= MAX_CHILDREN) throw new BadRequestException(`One person can look after ${MAX_CHILDREN} children's cards.`);
  }

  private async giveCard(manager: EntityManager, libraryId: string, childId: string) {
    await manager.query(
      `INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status", "card_number")
       VALUES ($1, $2, 'READER', 'ACTIVE', generate_library_card_number())`,
      [libraryId, childId],
    );
  }

  private async link(
    manager: EntityManager,
    link: { childId: string; guardianId: string; dateOfBirth: string; ownSignIn: boolean; linkedBy: string; limits: ChildLimitsDto },
  ) {
    const [{ adultOn, valid }] = await manager.query(
      `SELECT a::text AS "adultOn", $1::date <= CURRENT_DATE AND a > CURRENT_DATE AS "valid" FROM (SELECT ($1::date + INTERVAL '${ADULT_AGE} years')::date AS a) x`,
      [link.dateOfBirth],
    );
    if (!valid) throw new BadRequestException(`This is for children under ${ADULT_AGE}. Check the date of birth.`);
    const linked = await manager.query(
      `INSERT INTO "family_links" AS f ("child_user_id", "guardian_user_id", "adult_on", "own_sign_in", "max_loans", "children_only", "linked_by_user_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT ("child_user_id") DO NOTHING RETURNING 1`,
      [link.childId, link.guardianId, adultOn, link.ownSignIn, link.limits.maxLoans, link.limits.childrenOnly, link.linkedBy],
    );
    if (linked.length === 0) throw new ConflictException('This card is already linked to a parent. Remove that link first.');
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, childId: string, newValue: object,
  ) {
    return this.auditService.log(
      organizationId,
      { libraryId, actorUserId, action, entityType: 'FAMILY_LINK', entityId: childId, newValue },
      manager,
    );
  }
}
