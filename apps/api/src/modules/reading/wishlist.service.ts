import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { WishlistItemDto, WishlistSweepResult } from '@library/contracts';
import { inQuietHours, validTimeZone } from '../circulation/loan-reminders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

export const MAX_WISHLIST_ITEMS = 200;

/** Copies of "wishlist_items" w's book in its library. */
const COPIES = `
  FROM "book_copies" c
  JOIN "book_editions" e ON e.edition_id = c.edition_id
  WHERE e.book_id = w.book_id AND c.library_id = w.library_id`;
const ON_SHELF = `EXISTS (SELECT 1 ${COPIES} AND c.status = 'AVAILABLE' AND NOT c.reference_only)`;
const OWN_LOAN = `EXISTS (
  SELECT 1 FROM "loans" l
  JOIN "book_copies" c ON c.copy_id = l.copy_id
  JOIN "book_editions" e ON e.edition_id = c.edition_id
  WHERE e.book_id = w.book_id AND l.library_id = w.library_id
    AND l.reader_user_id = w.user_id AND l.status IN ('ACTIVE', 'OVERDUE'))`;
const OWN_HOLD = `EXISTS (
  SELECT 1 FROM "reservations" r
  JOIN "book_editions" e ON e.edition_id = r.edition_id
  WHERE e.book_id = w.book_id AND r.library_id = w.library_id
    AND r.reader_user_id = w.user_id AND r.status IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP'))`;
/** An edition to place a hold on: one on the shelf, else the one with the most copies to lend. */
const HOLD_EDITION = `(
  SELECT c.edition_id ${COPIES} AND c.status NOT IN ('LOST', 'DAMAGED', 'WITHDRAWN', 'IN_TRANSIT') AND NOT c.reference_only
  GROUP BY c.edition_id
  ORDER BY COUNT(*) FILTER (WHERE c.status = 'AVAILABLE' AND NOT c.reference_only) DESC, COUNT(*) DESC, c.edition_id
  LIMIT 1)`;

/**
 * Private want-to-read lists, one per reader and library. A book leaves the list
 * when the reader borrows it (LoansService.checkout).
 */
@Injectable()
export class WishlistService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /** The reader's list: books on the shelf now first, then the most recently added. */
  async list(organizationId: string, libraryId: string, userId: string): Promise<WishlistItemDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(
      `SELECT w.book_id, w.created_at, b.title, b.cover_url,
         (SELECT a.name FROM "authors" a JOIN "book_authors" ba ON ba.author_id = a.author_id
           WHERE ba.book_id = b.book_id ORDER BY a.name LIMIT 1) AS author_name,
         (SELECT cat.name FROM "categories" cat JOIN "book_categories" bc ON bc.category_id = cat.category_id
           WHERE bc.book_id = b.book_id ORDER BY cat.name LIMIT 1) AS category_name,
         (SELECT COUNT(*)::int ${COPIES} AND c.status = 'AVAILABLE' AND NOT c.reference_only) AS available_copies,
         (SELECT COUNT(*)::int ${COPIES} AND c.status NOT IN ('LOST', 'DAMAGED', 'WITHDRAWN', 'IN_TRANSIT')) AS total_copies,
         ${HOLD_EDITION} AS hold_edition_id,
         ${OWN_LOAN} AS on_loan,
         ${OWN_HOLD} AS on_hold
       FROM "wishlist_items" w
       JOIN "books" b ON b.book_id = w.book_id
       WHERE w.library_id = $1 AND w.user_id = $2 AND b.status = 'ACTIVE'
       ORDER BY (${ON_SHELF}) DESC, w.created_at DESC`,
      [libraryId, userId],
    );
    return rows.map((r: any) => ({
      bookId: r.book_id,
      title: r.title,
      authorName: r.author_name ?? null,
      categoryName: r.category_name ?? null,
      coverUrl: r.cover_url || undefined,
      addedAt: new Date(r.created_at).toISOString(),
      availableCopies: r.available_copies,
      totalCopies: r.total_copies,
      holdEditionId: r.hold_edition_id ?? null,
      mine: r.on_loan ? 'ON_LOAN' : r.on_hold ? 'ON_HOLD' : null,
    }));
  }

  /** Adding a book twice changes nothing. */
  async add(organizationId: string, libraryId: string, userId: string, bookId: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [found] = await tenantDs.query(
      `SELECT (SELECT COUNT(*)::int FROM "wishlist_items"
               WHERE "library_id" = $2 AND "user_id" = $3 AND "book_id" <> $1) AS others
       FROM "books" WHERE "book_id" = $1 AND "status" = 'ACTIVE'`,
      [bookId, libraryId, userId],
    );
    if (!found) throw new NotFoundException('That book is not in the catalog');
    if (found.others >= MAX_WISHLIST_ITEMS) {
      throw new BadRequestException(`Your list is full (${MAX_WISHLIST_ITEMS} books). Remove one to add another.`);
    }
    await tenantDs.query(
      `INSERT INTO "wishlist_items" ("library_id", "user_id", "book_id", "waiting")
       SELECT w.library_id, w.user_id, w.book_id, NOT ${ON_SHELF} AND NOT ${OWN_LOAN}
       FROM (SELECT $1::uuid AS library_id, $2::uuid AS user_id, $3::uuid AS book_id) w
       ON CONFLICT DO NOTHING`,
      [libraryId, userId, bookId],
    );
  }

  async remove(organizationId: string, libraryId: string, userId: string, bookId: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(
      `DELETE FROM "wishlist_items" WHERE "library_id" = $1 AND "user_id" = $2 AND "book_id" = $3`,
      [libraryId, userId, bookId],
    );
  }

  /**
   * Tells readers when a listed book that had no copy on the shelf has one again.
   * Works from what's on the shelf rather than from returns, so new copies, expired
   * holds and cancelled holds count too. Each time a book comes back is told once.
   */
  async sendBackOnShelfAlerts(
    organizationId: string,
    libraryId: string,
    { now = new Date(), respectQuietHours = true }: { now?: Date; respectQuietHours?: boolean } = {},
  ): Promise<WishlistSweepResult> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    // The reader's own loan doesn't count as the book being gone: they know when they return it.
    await tenantDs.query(
      `UPDATE "wishlist_items" w SET "waiting" = TRUE
       WHERE w.library_id = $1 AND NOT w.waiting AND NOT ${ON_SHELF} AND NOT ${OWN_LOAN}`,
      [libraryId],
    );

    const [library] = await tenantDs.query(`SELECT "timezone" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    if (respectQuietHours && inQuietHours(now, validTimeZone(library?.timezone))) {
      return { alertsSent: 0, quietHours: true };
    }

    return tenantDs.transaction(async (manager) => {
      const back: { user_id: string; book_id: string; title: string; edition_id: string | null; tell: boolean }[] =
        await manager.query(
          `SELECT w.user_id, w.book_id, b.title, ${HOLD_EDITION} AS edition_id,
             COALESCE(np.wishlist_alerts, TRUE) AND NOT ${OWN_HOLD} AND NOT ${OWN_LOAN} AND NOT EXISTS (
               SELECT 1 FROM "library_memberships" m
               WHERE m.library_id = w.library_id AND m.user_id = w.user_id AND m.status <> 'ACTIVE'
             ) AS tell
           FROM "wishlist_items" w
           JOIN "books" b ON b.book_id = w.book_id
           LEFT JOIN "notification_preferences" np ON np.user_id = w.user_id
           WHERE w.library_id = $1 AND w.waiting AND b.status = 'ACTIVE' AND ${ON_SHELF}
           ORDER BY w.created_at
           FOR UPDATE OF w`,
          [libraryId],
        );
      for (const item of back) {
        await manager.query(
          `UPDATE "wishlist_items" SET "waiting" = FALSE WHERE "library_id" = $1 AND "user_id" = $2 AND "book_id" = $3`,
          [libraryId, item.user_id, item.book_id],
        );
        if (!item.tell) continue;
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: item.user_id,
            libraryId,
            eventType: 'WISHLIST_BOOK_AVAILABLE',
            title: `Back on the shelf: ${item.title}`,
            body: `"${item.title}" from your want-to-read list is on the shelf again. Place a hold to have it kept for you.`,
            dedupeKey: `wishlist-back:${libraryId}:${item.user_id}:${item.book_id}:${now.getTime()}`,
            payload: { bookId: item.book_id, editionId: item.edition_id },
          },
          manager,
        );
      }
      return { alertsSent: back.filter((item) => item.tell).length, quietHours: false };
    });
  }
}
