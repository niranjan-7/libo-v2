import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BookNoteDto, SaveBookNoteRequest } from '@library/contracts';
import { toCsv } from '../reports/csv';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const MAX_NOTES = 5000;
const SELECT = `SELECT n."note_id" AS "noteId", n."book_id" AS "bookId", b."title" AS "bookTitle", n."kind", n."body", n."page", n."updated_at" AS "updatedAt",
    (SELECT a."name" FROM "book_authors" ba JOIN "authors" a USING ("author_id") WHERE ba."book_id" = b."book_id" ORDER BY a."name" LIMIT 1) AS "authorName"
  FROM "book_notes" n JOIN "books" b USING ("book_id")`;

/** Quotes and notes a reader keeps on books. Theirs alone: every query is limited to the person asking. */
@Injectable()
export class BookNotesService {
  constructor(private readonly tenantConnectionService: TenantConnectionService) {}

  async list(organizationId: string, userId: string, bookId?: string): Promise<BookNoteDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(`${SELECT} WHERE n."user_id" = $1 AND ($2::uuid IS NULL OR n."book_id" = $2) ORDER BY n."created_at" DESC`, [userId, bookId ?? null]);
  }

  async add(organizationId: string, userId: string, bookId: string, dto: SaveBookNoteRequest): Promise<BookNoteDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [{ count }] = await db.query(`SELECT COUNT(*)::int AS "count" FROM "book_notes" WHERE "user_id" = $1`, [userId]);
    if (count >= MAX_NOTES) throw new ConflictException(`You have ${MAX_NOTES} notes, which is the most we keep. Download and delete some first.`);
    const [saved] = await db.query(
      `INSERT INTO "book_notes" ("user_id", "book_id", "kind", "body", "page")
       SELECT $1, "book_id", $3, $4, $5 FROM "books" WHERE "book_id" = $2 RETURNING "note_id" AS "id"`,
      [userId, bookId, dto.kind, dto.body, dto.page],
    );
    if (!saved) throw new NotFoundException('That book is not in the catalog.');
    return this.one(organizationId, userId, saved.id);
  }

  async update(organizationId: string, userId: string, noteId: string, dto: SaveBookNoteRequest): Promise<BookNoteDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.query(`UPDATE "book_notes" SET "kind" = $3, "body" = $4, "page" = $5, "updated_at" = NOW() WHERE "note_id" = $1 AND "user_id" = $2`, [
      noteId, userId, dto.kind, dto.body, dto.page,
    ]);
    return this.one(organizationId, userId, noteId);
  }

  async remove(organizationId: string, userId: string, noteId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.query(`DELETE FROM "book_notes" WHERE "note_id" = $1 AND "user_id" = $2`, [noteId, userId]);
  }

  async export(organizationId: string, userId: string, format: 'csv' | 'txt'): Promise<string> {
    const notes = await this.list(organizationId, userId);
    if (format === 'csv') {
      return toCsv(
        ['Book', 'Author', 'Kind', 'Page', 'Text', 'Saved'],
        notes.map((n) => [n.bookTitle, n.authorName, n.kind === 'QUOTE' ? 'Quote' : 'Note', n.page, n.body, new Date(n.updatedAt).toISOString().slice(0, 10)]),
      );
    }
    const books = new Map<string, BookNoteDto[]>();
    for (const n of notes) books.set(n.bookId, [...(books.get(n.bookId) ?? []), n]);
    return [...books.values()]
      .map(([first, ...rest]) => {
        const heading = `${first.bookTitle}${first.authorName ? ` by ${first.authorName}` : ''}`;
        const lines = [first, ...rest].map((n) => `${n.kind === 'QUOTE' ? `"${n.body}"` : n.body}${n.page ? ` (page ${n.page})` : ''}`);
        return `${heading}\n${'='.repeat(heading.length)}\n\n${lines.join('\n\n')}\n`;
      })
      .join('\n\n');
  }

  private async one(organizationId: string, userId: string, noteId: string): Promise<BookNoteDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [note] = await db.query(`${SELECT} WHERE n."note_id" = $1 AND n."user_id" = $2`, [noteId, userId]);
    if (!note) throw new NotFoundException('That note is gone.');
    return note;
  }
}
