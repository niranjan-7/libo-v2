import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QuickFindResponse } from '@library/contracts';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { realEmail } from '../../common/placeholder-email';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { normalizeCardNumber } from '../library-card/library-card.service';

const PER_GROUP = 5;
const likeSafe = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/** One search box for the desk: members, books and copies of one library. */
@Injectable()
export class QuickFindService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
  ) {}

  async find(organizationId: string, libraryId: string, rawQuery: string): Promise<QuickFindResponse> {
    const q = rawQuery.trim();
    if (q.length < 2) return { copies: [], readers: [], books: [] };
    const contains = `%${likeSafe(q)}%`;
    const startsWith = `${likeSafe(q)}%`;
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    const [copies, books, readers] = await Promise.all([
      tenantDs.query(
        `SELECT c."copy_id" AS "copyId", b."book_id" AS "bookId", c."barcode", b."title" AS "bookTitle", c."status"
         FROM "book_copies" c
         JOIN "book_editions" e ON e."edition_id" = c."edition_id"
         JOIN "books" b ON b."book_id" = e."book_id"
         WHERE c."library_id" = $1 AND c."barcode" ILIKE $2
         ORDER BY (UPPER(c."barcode") = UPPER($3)) DESC, c."barcode"
         LIMIT ${PER_GROUP}`,
        [libraryId, contains, q],
      ),
      tenantDs.query(
        `SELECT b."book_id" AS "bookId", b."title",
                (SELECT a."name" FROM "authors" a JOIN "book_authors" ba ON ba."author_id" = a."author_id"
                 WHERE ba."book_id" = b."book_id" LIMIT 1) AS "authorName",
                (SELECT e."isbn" FROM "book_editions" e
                 WHERE e."book_id" = b."book_id" ORDER BY (REPLACE(e."isbn", '-', '') = $3) DESC NULLS LAST LIMIT 1) AS "isbn"
         FROM "books" b
         WHERE b."status" = 'ACTIVE' AND (
           b."title" ILIKE $1 OR ($3 <> '' AND EXISTS (
             SELECT 1 FROM "book_editions" e WHERE e."book_id" = b."book_id" AND REPLACE(e."isbn", '-', '') LIKE $3 || '%'
           )))
         ORDER BY (b."title" ILIKE $2) DESC, b."title"
         LIMIT ${PER_GROUP}`,
        [contains, startsWith, isbnDigits(q)],
      ),
      this.findReaders(organizationId, libraryId, q, contains, startsWith),
    ]);
    return { copies, books, readers };
  }

  /** Names and cards are in the library's database; email addresses are only in the shared one. */
  private async findReaders(organizationId: string, libraryId: string, q: string, contains: string, startsWith: string) {
    const byEmail: { user_id: string }[] = await this.userRepo.query(
      `SELECT u."user_id" FROM "users" u
       JOIN "org_memberships" m ON m."user_id" = u."user_id"
       WHERE m."organization_id" = $1 AND u."email" ILIKE $2 AND u."email" NOT LIKE '%.invalid'
       ORDER BY u."email" LIMIT 50`,
      [organizationId, contains],
    );
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(
      `SELECT m."user_id", m."card_number", m."role", p."display_name"
       FROM "library_memberships" m
       LEFT JOIN "reader_profiles" p ON p."user_id" = m."user_id"
       WHERE m."library_id" = $1
         AND (p."display_name" ILIKE $2 OR m."card_number" ILIKE $3 OR m."card_number" = $4 OR m."user_id" = ANY($5::uuid[]))
       ORDER BY COALESCE(m."card_number" = $4, FALSE) DESC, (p."display_name" ILIKE $3) DESC NULLS LAST, p."display_name"
       LIMIT ${PER_GROUP}`,
      [libraryId, contains, startsWith, normalizeCardNumber(q), byEmail.map((u) => u.user_id)],
    );
    if (rows.length === 0) return [];
    const users: { user_id: string; email: string }[] = await this.userRepo.query(
      `SELECT "user_id", "email" FROM "users" WHERE "user_id" = ANY($1::uuid[])`,
      [rows.map((r: any) => r.user_id)],
    );
    const emails = new Map(users.map((u) => [u.user_id, realEmail(u.email)]));
    return rows.map((r: any) => ({
      userId: r.user_id,
      name: r.display_name || emails.get(r.user_id) || 'Library member',
      email: emails.get(r.user_id) ?? null,
      cardNumber: r.card_number,
      role: r.role,
    }));
  }
}

/** The digits of an ISBN, or part of one from its start. Empty if it can't be one. */
function isbnDigits(q: string): string {
  const compact = q.replace(/[\s-]/g, '').toUpperCase();
  return /^\d{4,12}[\dX]?$/.test(compact) ? compact : '';
}
