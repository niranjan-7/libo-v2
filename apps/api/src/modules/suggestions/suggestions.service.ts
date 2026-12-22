import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CreateSuggestionResponse, PurchaseSuggestionDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { BookLookupService, normalizeIsbn } from '../catalog/book-lookup.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { notifyVoters } from './receive-suggestions';
import { CreateSuggestionDto, DecideSuggestionDto } from './suggestions.dto';

export const MAX_OPEN_SUGGESTIONS = 10;
const MAX_LISTED = 200;

interface Viewer {
  userId: string;
  isStaff: boolean;
}

/** Ignores case and extra spaces. */
const same = (column: string, param: string) =>
  `LOWER(REGEXP_REPLACE(TRIM(${column}), '\\s+', ' ', 'g')) = LOWER(REGEXP_REPLACE(TRIM(${param}), '\\s+', ' ', 'g'))`;

/** Books readers would like the library to buy. */
@Injectable()
export class SuggestionsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly bookLookup: BookLookupService,
  ) {}

  /** Everyone sees what is waiting or on order. Of the closed ones, readers see those they asked for. */
  async list(organizationId: string, libraryId: string, viewer: Viewer, show: 'open' | 'closed'): Promise<PurchaseSuggestionDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.select(
      tenantDs.manager,
      viewer,
      show === 'open'
        ? `s."library_id" = $2 AND s."status" IN ('OPEN', 'ORDERED') ORDER BY "votes" DESC, s."created_at"`
        : `s."library_id" = $2 AND s."status" IN ('RECEIVED', 'DECLINED')
             AND ($3 OR EXISTS (SELECT 1 FROM "purchase_suggestion_votes" v WHERE v."suggestion_id" = s."suggestion_id" AND v."user_id" = $1))
           ORDER BY s."updated_at" DESC`,
      [libraryId],
    );
  }

  /** A book already here is refused; one already suggested gets the reader's vote instead. */
  async create(organizationId: string, libraryId: string, viewer: Viewer, dto: CreateSuggestionDto): Promise<CreateSuggestionResponse> {
    const isbn = normalizeIsbn(dto.isbn);
    if (dto.isbn && !isbn) throw new BadRequestException('An ISBN has 10 or 13 digits. Check it, or leave it out and enter the title.');
    let { title, author } = dto;
    if (!title) {
      if (!isbn) throw new BadRequestException('Enter a title or an ISBN.');
      const found = await this.bookLookup.lookupIsbn(isbn);
      if (!found.title) throw new BadRequestException("We couldn't find that ISBN. Enter the title too.");
      title = found.title.slice(0, 500);
      author ??= found.authors[0]?.slice(0, 255);
    }

    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      // One at a time per library, so two readers can't both start the same suggestion.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`suggestions:${libraryId}`]);
      const params = [libraryId, isbn ?? null, title, author ?? null];
      const [owned] = await manager.query(
        `SELECT b."title" FROM "books" b
         JOIN "book_editions" e ON e."book_id" = b."book_id"
         JOIN "book_copies" c ON c."edition_id" = e."edition_id"
         WHERE c."library_id" = $1 AND c."status" NOT IN ('LOST', 'WITHDRAWN')
           AND (REGEXP_REPLACE(UPPER(e."isbn"), '[^0-9X]', '', 'g') = $2
             OR (${same('b."title"', '$3::text')} AND ($4::text IS NULL OR EXISTS (
               SELECT 1 FROM "book_authors" ba JOIN "authors" a ON a."author_id" = ba."author_id"
               WHERE ba."book_id" = b."book_id" AND ${same('a."name"', '$4::text')}))))
         LIMIT 1`,
        params,
      );
      if (owned) throw new ConflictException(`"${owned.title}" is already in this library. Find it in the catalog to place a hold.`);

      const [existing] = await manager.query(
        `SELECT "suggestion_id" FROM "purchase_suggestions" s
         WHERE "library_id" = $1 AND "status" IN ('OPEN', 'ORDERED')
           AND ("isbn" = $2 OR (${same('s."title"', '$3::text')}
             AND ($4::text IS NULL OR s."author" IS NULL OR ${same('s."author"', '$4::text')})))
         ORDER BY "created_at" LIMIT 1`,
        params,
      );
      let suggestionId: string = existing?.suggestion_id;
      if (!existing) {
        const [{ waiting }] = await manager.query(
          `SELECT COUNT(*)::int AS waiting FROM "purchase_suggestions"
           WHERE "library_id" = $1 AND "suggested_by_user_id" = $2 AND "status" = 'OPEN'`,
          [libraryId, viewer.userId],
        );
        if (waiting >= MAX_OPEN_SUGGESTIONS) {
          throw new BadRequestException(`You have ${MAX_OPEN_SUGGESTIONS} suggestions waiting. Take one back to add another.`);
        }
        const [row] = await manager.query(
          `INSERT INTO "purchase_suggestions" ("library_id", "isbn", "title", "author", "reason", "suggested_by_user_id")
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING "suggestion_id"`,
          [...params, dto.reason ?? null, viewer.userId],
        );
        suggestionId = row.suggestion_id;
      }
      await this.addVote(manager, suggestionId, viewer.userId);
      return { suggestion: await this.one(manager, viewer, libraryId, suggestionId), alreadySuggested: !!existing };
    });
  }

  async vote(organizationId: string, libraryId: string, viewer: Viewer, suggestionId: string): Promise<PurchaseSuggestionDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const { status } = await this.lock(manager, libraryId, suggestionId);
      if (status !== 'OPEN' && status !== 'ORDERED') throw new ConflictException('This suggestion is closed.');
      await this.addVote(manager, suggestionId, viewer.userId);
      return this.one(manager, viewer, libraryId, suggestionId);
    });
  }

  /** Takes the reader's vote back. A suggestion nobody wants any more is removed. */
  async unvote(organizationId: string, libraryId: string, userId: string, suggestionId: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.transaction(async (manager) => {
      const { status } = await this.lock(manager, libraryId, suggestionId);
      if (status !== 'OPEN') throw new ConflictException('The library has already decided on this suggestion.');
      await manager.query(`DELETE FROM "purchase_suggestion_votes" WHERE "suggestion_id" = $1 AND "user_id" = $2`, [suggestionId, userId]);
      await manager.query(
        `DELETE FROM "purchase_suggestions" s WHERE s."suggestion_id" = $1
           AND NOT EXISTS (SELECT 1 FROM "purchase_suggestion_votes" v WHERE v."suggestion_id" = s."suggestion_id")`,
        [suggestionId],
      );
    });
  }

  /** Approving puts the book on order. One on order can still be declined, if the order falls through. */
  async decide(
    organizationId: string,
    libraryId: string,
    viewer: Viewer,
    suggestionId: string,
    dto: DecideSuggestionDto,
  ): Promise<PurchaseSuggestionDto> {
    const approve = dto.decision === 'APPROVE';
    if (!approve && !dto.note) throw new BadRequestException('Say why, so the readers who asked know.');
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const before = await this.lock(manager, libraryId, suggestionId);
      if (before.status !== 'OPEN' && (approve || before.status !== 'ORDERED')) {
        throw new ConflictException('This suggestion has already been decided.');
      }
      const status = approve ? 'ORDERED' : 'DECLINED';
      await manager.query(
        `UPDATE "purchase_suggestions"
         SET "status" = $2, "decision_note" = $3, "decided_by_user_id" = $4, "decided_at" = NOW(), "updated_at" = NOW()
         WHERE "suggestion_id" = $1`,
        [suggestionId, status, dto.note ?? null, viewer.userId],
      );
      await notifyVoters(manager, this.notificationsService, organizationId, libraryId, suggestionId, {
        eventType: approve ? 'SUGGESTION_APPROVED' : 'SUGGESTION_DECLINED',
        title: approve ? `On order: ${before.title}` : `Not this time: ${before.title}`,
        body: approve
          ? `The library is getting "${before.title}". We'll tell you when it arrives.${dto.note ? ` ${dto.note}` : ''}`
          : `The library won't be getting "${before.title}": ${dto.note}`,
      });
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId: viewer.userId,
          action: `SUGGESTION_${approve ? 'APPROVED' : 'DECLINED'}`,
          entityType: 'PURCHASE_SUGGESTION',
          entityId: suggestionId,
          oldValue: { status: before.status },
          newValue: { status, title: before.title, note: dto.note },
        },
        manager,
      );
      return this.one(manager, viewer, libraryId, suggestionId);
    });
  }

  private addVote(manager: EntityManager, suggestionId: string, userId: string) {
    return manager.query(
      `INSERT INTO "purchase_suggestion_votes" ("suggestion_id", "user_id") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [suggestionId, userId],
    );
  }

  private async lock(manager: EntityManager, libraryId: string, suggestionId: string): Promise<{ status: string; title: string }> {
    const [row] = await manager.query(
      `SELECT "status", "title" FROM "purchase_suggestions" WHERE "suggestion_id" = $1 AND "library_id" = $2 FOR UPDATE`,
      [suggestionId, libraryId],
    );
    if (!row) throw new NotFoundException('That suggestion no longer exists.');
    return row;
  }

  private async one(manager: EntityManager, viewer: Viewer, libraryId: string, suggestionId: string) {
    const [row] = await this.select(manager, viewer, `s."library_id" = $2 AND s."suggestion_id" = $4`, [libraryId], [suggestionId]);
    return row;
  }

  /** $1 is the viewer, $2 the library and $3 whether they are staff. */
  private select(manager: EntityManager, viewer: Viewer, where: string, [libraryId]: [string], more: string[] = []): Promise<PurchaseSuggestionDto[]> {
    return manager.query(
      `SELECT s."suggestion_id" AS "suggestionId", s."title", s."author", s."isbn", s."status", s."book_id" AS "bookId",
              CASE WHEN $3::boolean OR s."suggested_by_user_id" = $1::uuid THEN s."reason" END AS "reason",
              (SELECT COUNT(*)::int FROM "purchase_suggestion_votes" v WHERE v."suggestion_id" = s."suggestion_id") AS "votes",
              EXISTS (SELECT 1 FROM "purchase_suggestion_votes" v
                      WHERE v."suggestion_id" = s."suggestion_id" AND v."user_id" = $1::uuid) AS "voted",
              CASE WHEN $3::boolean THEN p."display_name" END AS "suggestedByName",
              s."decision_note" AS "decisionNote", s."created_at" AS "createdAt", s."decided_at" AS "decidedAt"
       FROM "purchase_suggestions" s
       LEFT JOIN "reader_profiles" p ON p."user_id" = s."suggested_by_user_id"
       WHERE ${where} LIMIT ${MAX_LISTED}`,
      [viewer.userId, libraryId, viewer.isStaff, ...more],
    );
  }
}
