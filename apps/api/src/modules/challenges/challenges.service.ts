import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { ChallengeDto, ChallengesDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { familyOf, hasGuardian, isLinkedChild } from '../family/family-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { completeChallenges, completionNotice, COUNTED_LOANS, COUNTS } from './challenge-progress';
import { SaveChallengeDto } from './challenges.dto';

const KEEP_LISTED_DAYS = 60;
const LEADERS = 10;

/** Reading challenges. Nobody has to join: returned books count by themselves, and a badge follows. */
@Injectable()
export class ChallengesService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string, userId: string): Promise<ChallengesDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const today = (await loadLibraryCalendar(db, libraryId)).localDate(new Date());
    const people = await familyOf(db, libraryId, userId);
    const rows: (Omit<ChallengeDto, 'progress'> & { counts: { userId: string; books: number; completedAt: string | null }[] })[] = await db.query(
      `SELECT c."challenge_id" AS "challengeId", c."title", c."description", c."target_books" AS "targetBooks",
              c."starts_on"::text AS "startsOn", c."ends_on"::text AS "endsOn", c."category_id" AS "categoryId", g."name" AS "categoryName",
              c."audience", c."leaderboard",
              (SELECT COUNT(*)::int FROM "challenge_entries" e WHERE e."challenge_id" = c."challenge_id" AND e."completed_at" IS NOT NULL) AS "finishers",
              EXISTS (SELECT 1 FROM "challenge_entries" e WHERE e."challenge_id" = c."challenge_id" AND e."user_id" = $3 AND e."show_name") AS "showMyName",
              (SELECT jsonb_agg(jsonb_build_object('userId', u."id", 'completedAt', e."completed_at", 'books', (
                 SELECT COUNT(DISTINCT b."book_id") FROM ${COUNTED_LOANS} WHERE ${COUNTS} AND l."reader_user_id" = u."id")))
               FROM unnest($4::uuid[]) u("id")
               LEFT JOIN "challenge_entries" e ON e."challenge_id" = c."challenge_id" AND e."user_id" = u."id") AS "counts",
              CASE WHEN c."leaderboard" THEN COALESCE((
                SELECT jsonb_agg(jsonb_build_object('name', t."name", 'books', t."books") ORDER BY t."books" DESC, t."name")
                FROM (SELECT p."display_name" AS "name", COUNT(DISTINCT b."book_id") AS "books"
                      FROM ${COUNTED_LOANS}
                      JOIN "challenge_entries" e ON e."challenge_id" = c."challenge_id" AND e."user_id" = l."reader_user_id" AND e."show_name"
                      JOIN "reader_profiles" p ON p."user_id" = e."user_id"
                      WHERE ${COUNTS} AND NOT ${isLinkedChild('e."user_id"')}
                      GROUP BY p."user_id", p."display_name" ORDER BY COUNT(DISTINCT b."book_id") DESC, p."display_name" LIMIT ${LEADERS}) t), '[]') END AS "leaders"
       FROM "challenges" c LEFT JOIN "categories" g USING ("category_id")
       WHERE c."library_id" = $1 AND c."ends_on" >= $2::date - ${KEEP_LISTED_DAYS}
       ORDER BY c."ends_on" < $2::date, c."starts_on" > $2::date, c."ends_on", c."title" LIMIT 100`,
      [libraryId, today, userId, people.map((p) => p.userId)],
    );
    const [{ keepHistory }] = await db.query(
      `SELECT COALESCE((SELECT "keep_history" FROM "reading_preferences" WHERE "user_id" = $1), TRUE) AS "keepHistory"`,
      [userId],
    );
    return {
      today,
      challenges: rows.map(({ counts, ...challenge }) => ({
        ...challenge,
        progress: people.map((person) => ({ ...person, ...counts.find((c) => c.userId === person.userId)! })),
      })),
      categories: await db.query(`SELECT "category_id" AS "categoryId", "name" FROM "categories" ORDER BY "name"`),
      keepHistory,
      mayShowName: !(await hasGuardian(db, userId)),
    };
  }

  async create(organizationId: string, libraryId: string, staffUserId: string, dto: SaveChallengeDto): Promise<{ challengeId: string }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      await this.check(manager, dto);
      const challengeId = randomUUID();
      const [{ badge_id: badgeId }] = await manager.query(
        `INSERT INTO "badges" ("code", "name", "description", "criteria") VALUES ($1, $2, $3, $4) RETURNING "badge_id"`,
        [`CHALLENGE_${challengeId}`, dto.title, badgeText(dto), JSON.stringify({ challengeId })],
      );
      await manager.query(
        `INSERT INTO "challenges" ("challenge_id", "library_id", "badge_id", "created_by_user_id", "title", "description", "target_books",
           "starts_on", "ends_on", "category_id", "audience", "leaderboard")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [challengeId, libraryId, badgeId, staffUserId, ...values(dto)],
      );
      await this.complete(manager, organizationId, libraryId, challengeId);
      await this.log(manager, organizationId, libraryId, staffUserId, 'CHALLENGE_CREATED', challengeId, dto);
      return { challengeId };
    });
  }

  /** Who has finished stays finished; who now has enough books finishes at once. */
  async update(organizationId: string, libraryId: string, staffUserId: string, challengeId: string, dto: SaveChallengeDto): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.check(manager, dto);
      const { badge_id: badgeId } = await this.find(manager, libraryId, challengeId);
      await manager.query(
        `UPDATE "challenges" SET "title" = $2, "description" = $3, "target_books" = $4, "starts_on" = $5, "ends_on" = $6, "category_id" = $7,
           "audience" = $8, "leaderboard" = $9 WHERE "challenge_id" = $1`,
        [challengeId, ...values(dto)],
      );
      await manager.query(`UPDATE "badges" SET "name" = $2, "description" = $3 WHERE "badge_id" = $1`, [badgeId, dto.title, badgeText(dto)]);
      await this.complete(manager, organizationId, libraryId, challengeId);
      await this.log(manager, organizationId, libraryId, staffUserId, 'CHALLENGE_CHANGED', challengeId, dto);
    });
  }

  /** Badges already earned stay with their readers. */
  async remove(organizationId: string, libraryId: string, staffUserId: string, challengeId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { badge_id: badgeId, title } = await this.find(manager, libraryId, challengeId);
      await manager.query(`DELETE FROM "challenges" WHERE "challenge_id" = $1`, [challengeId]);
      await manager.query(
        `DELETE FROM "badges" b WHERE b."badge_id" = $1 AND NOT EXISTS (SELECT 1 FROM "reader_badges" r WHERE r."badge_id" = b."badge_id")`,
        [badgeId],
      );
      await this.log(manager, organizationId, libraryId, staffUserId, 'CHALLENGE_REMOVED', challengeId, { title });
    });
  }

  async showMyName(organizationId: string, libraryId: string, userId: string, challengeId: string, showName: boolean): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { leaderboard } = await this.find(manager, libraryId, challengeId);
      if (showName && !leaderboard) throw new BadRequestException('This challenge has no leaderboard.');
      if (showName && (await hasGuardian(manager, userId))) throw new ForbiddenException("Children's names aren't shown.");
      await manager.query(
        `INSERT INTO "challenge_entries" ("challenge_id", "user_id", "show_name") VALUES ($1, $2, $3)
         ON CONFLICT ("challenge_id", "user_id") DO UPDATE SET "show_name" = $3`,
        [challengeId, userId, showName],
      );
    });
  }

  private async complete(manager: EntityManager, organizationId: string, libraryId: string, challengeId: string) {
    for (const done of await completeChallenges(manager, { challengeId })) {
      await this.notificationsService.createNotification(organizationId, completionNotice(done, libraryId), manager);
    }
  }

  private async check(manager: EntityManager, dto: SaveChallengeDto) {
    if (dto.endsOn < dto.startsOn) throw new BadRequestException("The last day can't be before the first day.");
    if (!dto.categoryId) return;
    const [category] = await manager.query(`SELECT 1 FROM "categories" WHERE "category_id" = $1`, [dto.categoryId]);
    if (!category) throw new BadRequestException('That category is not in the catalog.');
  }

  private async find(manager: EntityManager, libraryId: string, challengeId: string) {
    const [challenge] = await manager.query(`SELECT * FROM "challenges" WHERE "library_id" = $1 AND "challenge_id" = $2 FOR UPDATE`, [
      libraryId,
      challengeId,
    ]);
    if (!challenge) throw new NotFoundException('That challenge is gone.');
    return challenge as { badge_id: string; title: string; leaderboard: boolean };
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, id: string, value: object,
  ) {
    return this.auditService.log(
      organizationId,
      { libraryId, actorUserId, action, entityType: 'CHALLENGE', entityId: id, newValue: { ...value } },
      manager,
    );
  }
}

const values = (dto: SaveChallengeDto) => [
  dto.title, dto.description, dto.targetBooks, dto.startsOn, dto.endsOn, dto.categoryId, dto.audience, dto.leaderboard,
];

const badgeText = ({ targetBooks }: SaveChallengeDto) => `Reading challenge: ${targetBooks} ${targetBooks === 1 ? 'book' : 'books'}`;
