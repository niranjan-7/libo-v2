import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { FeedItemDto, MyProfileDto, ReaderProfileDto, ReaderReviewDto, ReaderSummaryDto } from '@library/contracts';
import { hasGuardian, isLinkedChild } from '../family/family-rules';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { SaveMyProfileDto } from './profiles.dto';

/**
 * Readers of library $1 who chose to be seen, for a query with $2 as the viewer. The only way into anyone's
 * profile, shelf or feed entries, so making a profile private hides all of it at once. Never a child
 * under a parent's account.
 */
const VISIBLE = `"reader_public_profiles" v
  JOIN "library_memberships" m ON m."user_id" = v."user_id" AND m."library_id" = $1 AND m."status" = 'ACTIVE'
  JOIN "reader_profiles" p ON p."user_id" = v."user_id"
  LEFT JOIN "reader_follows" f ON f."followed_user_id" = v."user_id" AND f."follower_user_id" = $2`;
const IS_VISIBLE = `v."visible" AND NOT ${isLinkedChild('v."user_id"')}`;
const SUMMARY = `v."user_id" AS "userId", p."display_name" AS "name", v."about", f."follower_user_id" IS NOT NULL AS "following"`;

/** Books a visible reader has returned here. Nothing if they don't show it, or keep no reading history. */
const SHELF = `"loans" l
  JOIN "book_copies" c ON c."copy_id" = l."copy_id" JOIN "book_editions" e ON e."edition_id" = c."edition_id" JOIN "books" b ON b."book_id" = e."book_id"
  WHERE l."library_id" = $1 AND l."reader_user_id" = v."user_id" AND l."status" = 'RETURNED' AND l."in_reader_history" AND v."show_shelf"
    AND COALESCE((SELECT h."keep_history" FROM "reading_preferences" h WHERE h."user_id" = v."user_id"), TRUE)`;
const REVIEW = `jsonb_build_object('reviewId', r."review_id", 'bookId', b."book_id", 'bookTitle', b."title", 'coverUrl', b."cover_url",
  'rating', r."rating", 'title', r."title", 'body', r."body", 'writtenAt', r."created_at")`;
const REVIEWS = `"reviews" r JOIN "books" b USING ("book_id") WHERE r."user_id" = v."user_id" AND r."status" = 'PUBLISHED'`;
const BOOK = `jsonb_build_object('bookId', b."book_id", 'title', b."title", 'coverUrl', b."cover_url")`;

/** Public reader profiles, for those who want one, and following them. */
@Injectable()
export class ProfilesService {
  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  async readers(organizationId: string, libraryId: string, userId: string, search = ''): Promise<ReaderSummaryDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${SUMMARY} FROM ${VISIBLE}
       WHERE ${IS_VISIBLE} AND v."user_id" <> $2 AND strpos(LOWER(p."display_name"), LOWER($3)) > 0
       ORDER BY p."display_name" LIMIT 100`,
      [libraryId, userId, search],
    );
  }

  async mine(organizationId: string, libraryId: string, userId: string): Promise<MyProfileDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await db.query(
      `SELECT $1::uuid AS "userId", COALESCE(p."display_name", 'Library member') AS "name", COALESCE(v."visible", FALSE) AS "visible",
              COALESCE(v."show_shelf", FALSE) AS "showShelf", COALESCE(v."about", '') AS "about", COALESCE(h."keep_history", TRUE) AS "keepHistory",
              (SELECT COUNT(*)::int FROM "reader_follows" WHERE "followed_user_id" = $1) AS "followers"
       FROM (SELECT 1) one
       LEFT JOIN "reader_profiles" p ON p."user_id" = $1
       LEFT JOIN "reader_public_profiles" v ON v."user_id" = $1
       LEFT JOIN "reading_preferences" h ON h."user_id" = $1`,
      [userId],
    );
    const following = await db.query(
      `SELECT ${SUMMARY} FROM ${VISIBLE} WHERE ${IS_VISIBLE} AND f."follower_user_id" IS NOT NULL ORDER BY p."display_name"`,
      [libraryId, userId],
    );
    const allowed = !(await hasGuardian(db, userId));
    return { ...row, visible: row.visible && allowed, allowed, following };
  }

  async saveMine(organizationId: string, libraryId: string, userId: string, dto: SaveMyProfileDto): Promise<MyProfileDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    if (dto.visible && (await hasGuardian(db, userId))) {
      throw new ForbiddenException("A child's card can't have a public profile.");
    }
    await db.query(
      `INSERT INTO "reader_public_profiles" ("user_id", "visible", "show_shelf", "about") VALUES ($1, $2, $3, $4)
       ON CONFLICT ("user_id") DO UPDATE SET "visible" = $2, "show_shelf" = $3, "about" = $4, "updated_at" = NOW()`,
      [userId, dto.visible, dto.showShelf, dto.about],
    );
    return this.mine(organizationId, libraryId, userId);
  }

  async profile(organizationId: string, libraryId: string, viewerId: string, userId: string): Promise<ReaderProfileDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await db.query(
      `SELECT ${SUMMARY},
              (SELECT COUNT(*)::int FROM "reader_follows" n WHERE n."followed_user_id" = v."user_id") AS "followers",
              COALESCE((SELECT jsonb_agg(t."review") FROM (
                SELECT ${REVIEW} AS "review" FROM ${REVIEWS} ORDER BY r."created_at" DESC LIMIT 50) t), '[]') AS "reviews",
              (SELECT jsonb_agg(t."book" ORDER BY t."at" DESC) FROM (
                SELECT ${BOOK} AS "book", MAX(l."returned_at") AS "at" FROM ${SHELF}
                GROUP BY b."book_id" ORDER BY MAX(l."returned_at") DESC LIMIT 60) t) AS "shelf",
              COALESCE((SELECT jsonb_agg(g."name" ORDER BY rb."earned_at" DESC)
                FROM "reader_badges" rb JOIN "badges" g USING ("badge_id") WHERE rb."user_id" = v."user_id"), '[]') AS "badges"
       FROM ${VISIBLE} WHERE ${IS_VISIBLE} AND v."user_id" = $3`,
      [libraryId, viewerId, userId],
    );
    if (!row) throw new NotFoundException('This reader has no public profile.');
    return row;
  }

  async follow(organizationId: string, libraryId: string, userId: string, followedId: string): Promise<void> {
    if (userId === followedId) throw new BadRequestException("You can't follow yourself.");
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await this.requireVisible(manager, libraryId, userId, followedId);
      await manager.query(`INSERT INTO "reader_follows" ("follower_user_id", "followed_user_id") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
        userId,
        followedId,
      ]);
    });
  }

  async unfollow(organizationId: string, userId: string, followedId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.query(`DELETE FROM "reader_follows" WHERE "follower_user_id" = $1 AND "followed_user_id" = $2`, [userId, followedId]);
  }

  /** New reviews and finished books of those the caller follows, newest first. */
  async feed(organizationId: string, libraryId: string, userId: string): Promise<FeedItemDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows: { kind: FeedItemDto['kind']; userId: string; name: string; at: Date; item: unknown }[] = await db.query(
      `SELECT * FROM (
         SELECT 'REVIEW' AS "kind", v."user_id" AS "userId", p."display_name" AS "name", t."at", t."item"
         FROM ${VISIBLE} CROSS JOIN LATERAL (SELECT r."created_at" AS "at", ${REVIEW} AS "item" FROM ${REVIEWS}) t
         WHERE ${IS_VISIBLE} AND f."follower_user_id" IS NOT NULL
         UNION ALL
         SELECT 'FINISHED', v."user_id", p."display_name", t."at", t."item"
         FROM ${VISIBLE} CROSS JOIN LATERAL (SELECT MAX(l."returned_at") AS "at", ${BOOK} AS "item" FROM ${SHELF} GROUP BY b."book_id") t
         WHERE ${IS_VISIBLE} AND f."follower_user_id" IS NOT NULL
       ) x ORDER BY "at" DESC LIMIT 50`,
      [libraryId, userId],
    );
    return rows.map(({ item, at, kind, ...who }) => ({
      ...who,
      at: at.toISOString(),
      ...(kind === 'REVIEW' ? { kind, review: item as ReaderReviewDto } : { kind, book: item as { bookId: string; title: string; coverUrl: string | null } }),
    }));
  }

  private async requireVisible(manager: EntityManager, libraryId: string, viewerId: string, userId: string) {
    const [row] = await manager.query(`SELECT 1 FROM ${VISIBLE} WHERE ${IS_VISIBLE} AND v."user_id" = $3`, [libraryId, viewerId, userId]);
    if (!row) throw new NotFoundException('This reader has no public profile.');
  }
}
