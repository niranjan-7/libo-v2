import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DonationDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { BookLookupService, normalizeIsbn } from '../catalog/book-lookup.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { DecideDonationDto, OfferDonationDto } from './donations.dto';

export const MAX_OPEN_DONATIONS = 10;
const COLUMNS = `d."donation_id" AS "donationId", d."isbn", d."title", d."author", d."condition", d."message", d."show_name" AS "showName", d."status",
  d."staff_note" AS "staffNote", d."book_id" AS "bookId", d."created_at" AS "createdAt"`;

/** Books readers offer to the library. An accepted one goes through the ordinary import when it arrives. */
@Injectable()
export class DonationsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly bookLookup: BookLookupService,
  ) {}

  async mine(organizationId: string, libraryId: string, userId: string): Promise<DonationDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${COLUMNS} FROM "book_donations" d WHERE d."library_id" = $1 AND d."donor_user_id" = $2 ORDER BY d."created_at" DESC LIMIT 100`,
      [libraryId, userId],
    );
  }

  async forStaff(organizationId: string, libraryId: string): Promise<DonationDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(
      `SELECT ${COLUMNS}, COALESCE(p."display_name", 'Library member') AS "donorName",
              (SELECT COUNT(*)::int FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
               WHERE c."library_id" = d."library_id" AND c."status" NOT IN ('LOST', 'WITHDRAWN')
                 AND (REGEXP_REPLACE(UPPER(e."isbn"), '[^0-9X]', '', 'g') = d."isbn" OR LOWER(b."title") = LOWER(d."title"))) AS "alreadyHere"
       FROM "book_donations" d LEFT JOIN "reader_profiles" p ON p."user_id" = d."donor_user_id"
       WHERE d."library_id" = $1 AND (d."status" IN ('OFFERED', 'ACCEPTED') OR d."updated_at" > NOW() - INTERVAL '90 days')
       ORDER BY d."status" = 'OFFERED' DESC, d."status" = 'ACCEPTED' DESC, d."updated_at" DESC LIMIT 200`,
      [libraryId],
    );
  }

  async offer(organizationId: string, libraryId: string, userId: string, dto: OfferDonationDto): Promise<void> {
    const isbn = normalizeIsbn(dto.isbn);
    if (dto.isbn && !isbn) throw new BadRequestException('An ISBN has 10 or 13 digits. Check it, or leave it out and enter the title.');
    let { title, author } = dto;
    if (!title) {
      if (!isbn) throw new BadRequestException('Enter an ISBN or a title.');
      const found = await this.bookLookup.lookupIsbn(isbn);
      if (!found.title) throw new BadRequestException("We couldn't find that ISBN. Enter the title too.");
      title = found.title.slice(0, 500);
      author ??= found.authors[0]?.slice(0, 255);
    }
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`donations:${userId}`]);
      const [{ open }] = await manager.query(
        `SELECT COUNT(*)::int AS "open" FROM "book_donations" WHERE "library_id" = $1 AND "donor_user_id" = $2 AND "status" IN ('OFFERED', 'ACCEPTED')`,
        [libraryId, userId],
      );
      if (open >= MAX_OPEN_DONATIONS) throw new ConflictException(`You have ${MAX_OPEN_DONATIONS} books on offer. For more, please talk to the library.`);
      await manager.query(
        `INSERT INTO "book_donations" ("library_id", "donor_user_id", "isbn", "title", "author", "condition", "message", "show_name")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [libraryId, userId, isbn ?? null, title, author ?? null, dto.condition, dto.message, dto.showName],
      );
    });
  }

  async takeBack(organizationId: string, libraryId: string, userId: string, donationId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [, removed] = await db.query(
      `DELETE FROM "book_donations" WHERE "donation_id" = $1 AND "library_id" = $2 AND "donor_user_id" = $3 AND "status" IN ('OFFERED', 'ACCEPTED')`,
      [donationId, libraryId, userId],
    );
    if (!removed) throw new ConflictException('This offer is closed already.');
  }

  /** An accepted one can still be declined, for example if it isn't as described. */
  async decide(organizationId: string, libraryId: string, staffUserId: string, donationId: string, dto: DecideDonationDto): Promise<void> {
    if (!dto.accept && !dto.note) throw new BadRequestException('Say why, so the reader knows.');
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const [donation] = await manager.query(
        `SELECT "status", "title", "donor_user_id" FROM "book_donations" WHERE "donation_id" = $1 AND "library_id" = $2 FOR UPDATE`,
        [donationId, libraryId],
      );
      if (!donation) throw new NotFoundException('That offer is gone.');
      if (donation.status !== 'OFFERED' && (dto.accept || donation.status !== 'ACCEPTED')) {
        throw new ConflictException('This offer has already been answered.');
      }
      const status = dto.accept ? 'ACCEPTED' : 'DECLINED';
      await manager.query(
        `UPDATE "book_donations" SET "status" = $2, "staff_note" = $3, "decided_by_user_id" = $4, "updated_at" = NOW() WHERE "donation_id" = $1`,
        [donationId, status, dto.note, staffUserId],
      );
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId: donation.donor_user_id,
          libraryId,
          eventType: `DONATION_${status}`,
          title: dto.accept ? `Yes please: ${donation.title}` : `Not this time: ${donation.title}`,
          body: dto.accept
            ? `The library would like "${donation.title}". Please bring it to the desk.${dto.note ? ` ${dto.note}` : ''}`
            : `Thank you for offering "${donation.title}". The library can't take it: ${dto.note}`,
          dedupeKey: `donation-${status}:${donationId}`,
          payload: { donationId },
        },
        manager,
      );
      await this.auditService.log(
        organizationId,
        {
          libraryId, actorUserId: staffUserId, action: `DONATION_${status}`, entityType: 'DONATION', entityId: donationId,
          newValue: { title: donation.title, note: dto.note },
        },
        manager,
      );
    });
  }
}
