import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DeskTodayDto, DeskTodayList, ReaderTimelineDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { CirculationPolicyService } from '../circulation/circulation-policy.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const FIRST_FEW = 5;
const PAGE = 50;

const LOAN_FROM = `"loans" n
  JOIN "libraries" l ON l."library_id" = n."library_id"
  JOIN "book_copies" c ON c."copy_id" = n."copy_id"
  JOIN "book_editions" e ON e."edition_id" = c."edition_id"
  JOIN "books" b ON b."book_id" = e."book_id"
  LEFT JOIN "reader_profiles" p ON p."user_id" = n."reader_user_id"`;

/** Each list as [columns, from and where, order]; $1 is the library. The loan and hold lists match the desk's own filters. */
const TODAY: Record<keyof DeskTodayDto, [string, string, string]> = {
  dueToday: [
    `n."loan_id" AS "id", b."title", p."display_name" AS "readerName", n."due_at" AS "at"`,
    `${LOAN_FROM} WHERE n."library_id" = $1 AND n."status" IN ('ACTIVE', 'OVERDUE')
       AND (n."due_at" AT TIME ZONE l."timezone")::date = (NOW() AT TIME ZONE l."timezone")::date`,
    `n."due_at", n."loan_id"`,
  ],
  overdue: [
    `n."loan_id" AS "id", b."title", p."display_name" AS "readerName", n."due_at" AS "at"`,
    `${LOAN_FROM} WHERE n."library_id" = $1 AND (n."status" = 'OVERDUE' OR (n."status" = 'ACTIVE' AND n."due_at" < NOW()))`,
    `n."due_at", n."loan_id"`,
  ],
  readyForPickup: [
    `r."reservation_id" AS "id", b."title", p."display_name" AS "readerName", r."pickup_deadline_at" AS "at"`,
    `"reservations" r JOIN "book_editions" e ON e."edition_id" = r."edition_id" JOIN "books" b ON b."book_id" = e."book_id"
       LEFT JOIN "reader_profiles" p ON p."user_id" = r."reader_user_id"
     WHERE r."library_id" = $1 AND r."status" = 'READY_FOR_PICKUP'`,
    `r."pickup_deadline_at" NULLS LAST, r."reservation_id"`,
  ],
  newMembers: [
    `q."request_id" AS "id", q."applicant_name" AS "title", NULL AS "readerName", q."created_at" AS "at"`,
    `"reader_access_requests" q WHERE q."library_id" = $1 AND q."status" = 'PENDING'`,
    `q."created_at", q."request_id"`,
  ],
};

/** Everything about one reader at one library; $1 library, $2 reader. */
const TIMELINE = `
  WITH "borrowed" AS (
    SELECT n.*, b."title", c."barcode" FROM "loans" n
    JOIN "book_copies" c ON c."copy_id" = n."copy_id"
    JOIN "book_editions" e ON e."edition_id" = c."edition_id" JOIN "books" b ON b."book_id" = e."book_id"
    WHERE n."library_id" = $1 AND n."reader_user_id" = $2
  ), "holds" AS (
    SELECT r.*, b."title" FROM "reservations" r
    JOIN "book_editions" e ON e."edition_id" = r."edition_id" JOIN "books" b ON b."book_id" = e."book_id"
    WHERE r."library_id" = $1 AND r."reader_user_id" = $2
  )
  SELECT "loan_id" AS "id", 'BORROWED' AS "kind", "checked_out_at" AS "at", "title" AS "text", "barcode" AS "detail",
         NULL::numeric AS "amount", NULL::uuid AS "author" FROM "borrowed"
  UNION ALL SELECT "loan_id", 'RETURNED', "returned_at", "title", "barcode", NULL, NULL FROM "borrowed" WHERE "returned_at" IS NOT NULL
  UNION ALL SELECT "reservation_id", 'HOLD_PLACED', "created_at", "title", NULL, NULL, NULL FROM "holds"
  UNION ALL SELECT "reservation_id", 'HOLD_COLLECTED', "fulfilled_at", "title", NULL, NULL, NULL FROM "holds" WHERE "fulfilled_at" IS NOT NULL
  UNION ALL SELECT "reservation_id", 'HOLD_CANCELLED', "cancelled_at", "title", NULL, NULL, NULL FROM "holds" WHERE "cancelled_at" IS NOT NULL
  UNION ALL SELECT f."fine_id", 'FINE', f."created_at", COALESCE(n."title", ''), f."fine_type", f."amount", NULL
    FROM "fines" f LEFT JOIN "borrowed" n ON n."loan_id" = f."loan_id" WHERE f."library_id" = $1 AND f."reader_user_id" = $2
  UNION ALL SELECT t."transaction_id", 'PAYMENT', t."created_at", COALESCE(t."notes", ''), t."transaction_type",
         CASE WHEN t."direction" = 'CREDIT' THEN t."amount" ELSE -t."amount" END, NULL
    FROM "wallet_transactions" t JOIN "wallets" w USING ("wallet_id") WHERE w."library_id" = $1 AND w."user_id" = $2
  UNION ALL SELECT o."note_id", 'NOTE', o."created_at", o."body", p."display_name", NULL, o."author_user_id"
    FROM "reader_notes" o LEFT JOIN "reader_profiles" p ON p."user_id" = o."author_user_id"
    WHERE o."library_id" = $1 AND o."reader_user_id" = $2`;

export interface NoteViewer {
  userId: string;
  isAdmin: boolean;
}

/** Today's work at the desk, and what happened with one reader. */
@Injectable()
export class DeskService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    private readonly auditService: AuditService,
  ) {}

  async today(organizationId: string, libraryId: string): Promise<DeskTodayDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const lists = await Promise.all(
      Object.entries(TODAY).map(async ([name, [columns, from, order]]): Promise<[string, DeskTodayList]> => {
        const rows = await db.query(
          `SELECT ${columns}, COUNT(*) OVER ()::int AS "count" FROM ${from} ORDER BY ${order} LIMIT ${FIRST_FEW}`,
          [libraryId],
        );
        return [
          name,
          {
            count: rows[0]?.count ?? 0,
            items: rows.map(({ count: _count, at, ...item }: any) => ({ ...item, at: at && new Date(at).toISOString() })),
          },
        ];
      }),
    );
    return Object.fromEntries(lists) as unknown as DeskTodayDto;
  }

  async timeline(
    organizationId: string,
    libraryId: string,
    readerUserId: string,
    viewer: NoteViewer,
    offset: number,
  ): Promise<ReaderTimelineDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const readerName = await this.member(db, libraryId, readerUserId);
    const rows = await db.query(`${TIMELINE} ORDER BY "at" DESC, "kind", "id" LIMIT ${PAGE + 1} OFFSET $3`, [
      libraryId,
      readerUserId,
      offset,
    ]);
    const { currencyCode } = await this.policyService.getCirculationPolicy(organizationId, libraryId);
    return {
      readerName,
      currencyCode,
      hasMore: rows.length > PAGE,
      items: rows.slice(0, PAGE).map(({ author, amount, at, ...entry }: any) => ({
        ...entry,
        at: new Date(at).toISOString(),
        amount: amount === null ? null : parseFloat(amount),
        canDelete: entry.kind === 'NOTE' && (viewer.isAdmin || author === viewer.userId),
      })),
    };
  }

  async addNote(organizationId: string, libraryId: string, readerUserId: string, authorUserId: string, body: string) {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await this.member(db, libraryId, readerUserId);
    const [note] = await db.query(
      `INSERT INTO "reader_notes" ("library_id", "reader_user_id", "body", "author_user_id") VALUES ($1, $2, $3, $4)
       RETURNING "note_id" AS "noteId"`,
      [libraryId, readerUserId, body, authorUserId],
    );
    return note as { noteId: string };
  }

  /** People may take back their own notes; owners and admins any note. */
  async deleteNote(organizationId: string, libraryId: string, noteId: string, viewer: NoteViewer): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const [note] = await manager.query(
        `SELECT * FROM "reader_notes" WHERE "note_id" = $1 AND "library_id" = $2 FOR UPDATE`,
        [noteId, libraryId],
      );
      if (!note) throw new NotFoundException('That note is gone.');
      if (!viewer.isAdmin && note.author_user_id !== viewer.userId) {
        throw new ForbiddenException('Only the person who wrote a note, or an admin, can delete it.');
      }
      await manager.query(`DELETE FROM "reader_notes" WHERE "note_id" = $1`, [noteId]);
      // That it was deleted, not what it said.
      await this.auditService.log(
        organizationId,
        { libraryId, actorUserId: viewer.userId, action: 'READER_NOTE_DELETED', entityType: 'READER_NOTE', entityId: noteId },
        manager,
      );
    });
  }

  private async member(db: { query: (sql: string, params: unknown[]) => Promise<any[]> }, libraryId: string, userId: string) {
    const [row] = await db.query(
      `SELECT p."display_name" AS "name" FROM "library_memberships" m LEFT JOIN "reader_profiles" p USING ("user_id")
       WHERE m."library_id" = $1 AND m."user_id" = $2`,
      [libraryId, userId],
    );
    if (!row) throw new NotFoundException('That person is not a member of this library.');
    return (row.name as string | null) ?? 'Library member';
  }
}
