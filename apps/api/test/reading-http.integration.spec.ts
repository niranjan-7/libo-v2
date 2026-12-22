/**
 * What readers get from Phase 1 over HTTP: want-to-read lists and their alerts,
 * renewals, hold estimates, and reading history with goals.
 */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { WishlistService } from '../src/modules/reading/wishlist.service';
import { JobsSchedulerService } from '../src/modules/jobs/jobs-scheduler.service';

interface Copy {
  barcode: string;
  bookId: string;
  editionId: string;
}

const NOON_IST = new Date('2026-03-10T06:30:00.000Z');
const NIGHT_IST = new Date('2026-03-10T18:30:00.000Z');

describe('Reader features over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  /** Books with exactly one lendable copy each, so taking it empties the shelf. */
  let singles: Copy[];

  const path = (p: string, lib = fx.lib1) => fx.libPath(fx.orgId, lib, p);
  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', p: string, body?: object) => {
    const req = fx.api()[method](path(p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const checkout = async (reader: TestUser, copy: Copy) =>
    (await send(fx.librarian, 'post', '/circulation/checkout', { barcode: copy.barcode, readerUserId: reader.userId }).expect(201))
      .body as { loanId: string };
  const giveBack = (copy: Copy) => send(fx.librarian, 'post', '/circulation/return', { barcode: copy.barcode }).expect(201);
  const alerts = (user: TestUser) =>
    db.query(`SELECT * FROM "notifications" WHERE "user_id" = $1 AND "event_type" = 'WISHLIST_BOOK_AVAILABLE'`, [user.userId]);
  const sweep = (now = NOON_IST) => fx.app.get(WishlistService).sendBackOnShelfAlerts(fx.orgId, fx.lib1, { now });
  const setLoan = (loanId: string, set: string) => db.query(`UPDATE "loans" SET ${set} WHERE "loan_id" = $1`, [loanId]);

  beforeAll(async () => {
    fx = await createHttpFixture('reading');
    await fx.seedDemo(fx.lib1);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    const rows = await db.query(
      `SELECT MIN(c.barcode) AS barcode, e.book_id AS "bookId", MIN(e.edition_id::text) AS "editionId"
       FROM "book_copies" c JOIN "book_editions" e ON e.edition_id = c.edition_id
       WHERE c.library_id = $1 GROUP BY e.book_id`,
      [fx.lib1],
    );
    singles = rows;
    // One copy per book; the rest go out of the way.
    await db.query(`UPDATE "book_copies" SET "status" = 'WITHDRAWN' WHERE "library_id" = $1 AND NOT ("barcode" = ANY($2))`, [
      fx.lib1,
      singles.map((c) => c.barcode),
    ]);
    await db.query(`UPDATE "book_copies" SET "status" = 'AVAILABLE' WHERE "library_id" = $1 AND "barcode" = ANY($2)`, [
      fx.lib1,
      singles.map((c) => c.barcode),
    ]);
    expect(singles.length).toBeGreaterThanOrEqual(5);
  }, 180000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  describe('want to read', () => {
    it('is a private list per reader, and outsiders get nothing', async () => {
      const [a, b] = singles;
      await send(fx.readerA, 'put', `/wishlist/${a.bookId}`).expect(204);
      await send(fx.readerA, 'put', `/wishlist/${a.bookId}`).expect(204);
      await send(fx.readerA, 'put', `/wishlist/${b.bookId}`).expect(204);

      const mine = await send(fx.readerA, 'get', '/wishlist').expect(200);
      expect(mine.body.map((i: any) => i.bookId).sort()).toEqual([a.bookId, b.bookId].sort());
      expect(mine.body[0]).toMatchObject({ availableCopies: 1, totalCopies: 1, mine: null });
      expect((await send(fx.readerB, 'get', '/wishlist').expect(200)).body).toEqual([]);
      expect((await send(fx.owner, 'get', '/wishlist').expect(200)).body).toEqual([]);
      await send(fx.otherOwner, 'get', '/wishlist').expect(403);

      await send(fx.readerA, 'delete', `/wishlist/${b.bookId}`).expect(204);
      expect((await send(fx.readerA, 'get', '/wishlist').expect(200)).body).toHaveLength(1);
      await send(fx.readerA, 'put', '/wishlist/00000000-0000-4000-8000-000000000000').expect(404);
      await send(fx.readerA, 'put', '/wishlist/not-an-id').expect(400);
    });

    it('tells the reader once each time a book comes back, and not at night', async () => {
      const [a] = singles;
      await checkout(fx.readerB, a);
      expect(await sweep()).toEqual({ alertsSent: 0, quietHours: false });
      await giveBack(a);

      expect(await sweep(NIGHT_IST)).toEqual({ alertsSent: 0, quietHours: true });
      expect((await sweep()).alertsSent).toBe(1);
      expect((await sweep()).alertsSent).toBe(0);
      const [alert] = await alerts(fx.readerA);
      expect(alert.payload).toEqual({ bookId: a.bookId, editionId: a.editionId });

      const again = new Date(NOON_IST.getTime() + 86_400_000);
      await checkout(fx.readerB, a);
      await sweep(again);
      await giveBack(a);
      expect((await sweep(again)).alertsSent).toBe(1);
      expect(await alerts(fx.readerA)).toHaveLength(2);
    });

    it('respects the reader’s alert setting', async () => {
      const [a] = singles;
      await send(fx.readerA, 'put', '/notifications/preferences', { wishlistAlerts: false }).expect(200);
      await checkout(fx.readerB, a);
      await sweep();
      await giveBack(a);
      expect((await sweep()).alertsSent).toBe(0);
      await send(fx.readerA, 'put', '/notifications/preferences', { wishlistAlerts: true }).expect(200);
      // Switching alerts back on doesn't bring up old news.
      expect((await sweep()).alertsSent).toBe(0);
    });

    it('drops a book the reader borrows', async () => {
      const [a] = singles;
      await checkout(fx.readerA, a);
      expect((await send(fx.readerA, 'get', '/wishlist').expect(200)).body).toEqual([]);

      // Listed again while they still have it: their own return is no news to them.
      await send(fx.readerA, 'put', `/wishlist/${a.bookId}`).expect(204);
      expect((await send(fx.readerA, 'get', '/wishlist').expect(200)).body[0].mine).toBe('ON_LOAN');
      await sweep();
      await giveBack(a);
      expect((await sweep()).alertsSent).toBe(0);
    });

    it('is swept on schedule', async () => {
      const summary = await fx.app.get(JobsSchedulerService).sweepAllLibraries('WISHLIST_ALERT_SWEEP', [fx.orgId]);
      expect(summary).toMatchObject({ ran: 2, failed: 0 });
    });
  });

  describe('renewals and holds', () => {
    it('blocks a reader but not the desk, and says why', async () => {
      const [, , book] = singles;
      const { loanId } = await checkout(fx.readerA, book);
      await setLoan(loanId, `"due_at" = NOW() + INTERVAL '2 days'`);
      const renewal = async () =>
        (await send(fx.readerA, 'get', '/circulation/my-circulation').expect(200)).body.activeLoans.find(
          (l: any) => l.loanId === loanId,
        ).renewal;
      const extend = (user: TestUser) => send(user, 'post', `/circulation/loans/${loanId}/extend`);
      expect((await renewal()).allowed).toBe(true);

      // An unpaid fine over the limit.
      const [fine] = await db.query(
        `INSERT INTO "fines" ("library_id", "reader_user_id", "fine_type", "amount", "outstanding_amount")
         VALUES ($1, $2, 'MANUAL_CHARGE', 150, 150) RETURNING "fine_id"`,
        [fx.lib1, fx.readerA.userId],
      );
      expect(await renewal()).toMatchObject({ allowed: false, reason: expect.stringContaining('unpaid fines') });
      expect((await extend(fx.readerA).expect(409)).body.message).toContain('unpaid fines');
      await db.query(`DELETE FROM "fines" WHERE "fine_id" = $1`, [fine.fine_id]);

      // Someone waiting.
      const hold = await send(fx.readerB, 'post', '/circulation/reservations', { editionId: book.editionId }).expect(201);
      expect(hold.body).toMatchObject({ status: 'WAITLISTED', queuePosition: 1, estimatedWaitDays: 21 });
      expect((await renewal()).reason).toContain('waiting');
      await extend(fx.readerA).expect(409);
      await extend(fx.readerB).expect(403);

      // The desk can, even once it's overdue, and the audit log says what was overridden.
      await setLoan(loanId, `"due_at" = NOW() - INTERVAL '2 days', "status" = 'OVERDUE'`);
      const renewed = await extend(fx.librarian).expect(201);
      expect(renewed.body).toMatchObject({ status: 'ACTIVE', isOverdue: false, extensionCount: 1 });
      const [log] = await db.query(`SELECT * FROM "system_audit_logs" WHERE "action" = 'EXTEND_LOAN' AND "entity_id" = $1`, [loanId]);
      expect(log.new_value.overrode).toContain('overdue');
    });

    it('holds staff to the rules for their own loans', async () => {
      const [, , , book] = singles;
      const { loanId } = await checkout(fx.librarian, book);
      await setLoan(loanId, `"due_at" = NOW() - INTERVAL '1 day'`);
      await send(fx.librarian, 'post', `/circulation/loans/${loanId}/extend`).expect(409);
      await giveBack(book);
    });

    it('estimates the wait from how long the book is usually kept', async () => {
      const [, , book] = singles;
      const [copy] = await db.query(`SELECT "copy_id" FROM "book_copies" WHERE "barcode" = $1 AND "library_id" = $2`, [book.barcode, fx.lib1]);
      await db.query(
        `INSERT INTO "loans" ("library_id", "copy_id", "reader_user_id", "checked_out_by_user_id", "checked_out_at", "due_at", "returned_at", "status")
         SELECT $1, $2, $3, $3, NOW() - INTERVAL '90 days', NOW() - INTERVAL '70 days', NOW() - make_interval(days => 90 - d), 'RETURNED'
         FROM unnest(ARRAY[9, 10, 30]) d`,
        [fx.lib1, copy.copy_id, fx.owner.userId],
      );
      const second = await send(fx.owner, 'post', '/circulation/reservations', { editionId: book.editionId }).expect(201);
      expect(second.body).toMatchObject({ queuePosition: 2, estimatedWaitDays: 20 });
      const listed = await send(fx.readerB, 'get', '/circulation/my-circulation').expect(200);
      expect(listed.body.reservations[0]).toMatchObject({ queuePosition: 1, estimatedWaitDays: 10 });
    });

    it('tells the reader which shelf a ready hold is on', async () => {
      const [, , book] = singles;
      await giveBack(book);
      const holds = async () => (await send(fx.readerB, 'get', '/circulation/my-circulation').expect(200)).body.reservations;
      const [{ reservationId }] = await holds();
      await send(fx.librarian, 'post', `/circulation/reservations/${reservationId}/ready-for-pickup`, {}).expect(201);
      const [ready] = await holds();
      expect(ready.status).toBe('READY_FOR_PICKUP');
      expect(ready.pickupLocationName).toBeTruthy();
      expect(ready.queuePosition).toBeUndefined();
    });
  });

  describe('reading history and goals', () => {
    let reader: TestUser;
    const year = async (user = reader, query = '') => (await send(user, 'get', `/reading${query}`).expect(200)).body;
    const readBook = async (copy: Copy) => {
      const loan = await checkout(reader, copy);
      await giveBack(copy);
      return loan;
    };

    beforeAll(() => {
      reader = fx.readerB;
    });

    it('lists returned books, counts a reread once, and follows a goal', async () => {
      await send(reader, 'delete', '/reading/history').expect(200); // loans from the tests above
      const [, first, , , second] = singles;
      await readBook(first);
      await readBook(first);
      const older = await readBook(second);
      await setLoan(older.loanId, `"checked_out_at" = '2024-12-20', "returned_at" = '2024-12-31T19:00:00Z'`); // 2025 in India

      const now = await year();
      expect(now).toMatchObject({ keepHistory: true, booksFinished: 1, goal: null, year: now.currentYear });
      expect(now.items).toHaveLength(2);
      expect(now.genres.reduce((n: number, g: any) => n + g.books, 0)).toBe(1);
      expect(now.years).toEqual([now.currentYear, 2025]);
      expect((await year(reader, '?year=2025')).items).toHaveLength(1);

      const goal = await send(reader, 'put', '/reading/goal', { target: 12 }).expect(200);
      expect(goal.body.goal).toEqual({ target: 12, finished: 1 });
      await send(reader, 'put', '/reading/goal', { target: 0 }).expect(400);
      await send(reader, 'put', '/reading/goal', {}).expect(400);
      expect((await send(reader, 'put', '/reading/goal', { target: null }).expect(200)).body.goal).toBeNull();
    });

    it('is only ever the caller’s own', async () => {
      const staff = await year(fx.owner);
      expect(staff.items.every((i: any) => i.bookId !== singles[1].bookId)).toBe(true);
      await fx.api().get(path('/reading')).set(fx.auth(fx.otherOwner)).expect(403);
      await fx.api().get(path('/reading')).expect(401);
    });

    it('downloads as a spreadsheet', async () => {
      const res = await send(reader, 'get', '/reading/history.csv').expect(200);
      expect(res.headers['content-disposition']).toMatch(/my-reading-\d{4}-\d\d-\d\d\.csv/);
      const lines = res.text.trim().split('\r\n');
      expect(lines[0]).toContain('Title,Author,Genre,Library,Borrowed,Returned');
      expect(lines).toHaveLength(4);
    });

    it('shows nothing while off, and never picks up what was read meanwhile', async () => {
      const off = await send(reader, 'put', '/reading/preferences', { keepHistory: false }).expect(200);
      expect(off.body).toMatchObject({ keepHistory: false, items: [], booksFinished: 0 });
      await send(reader, 'put', '/reading/goal', { target: 5 }).expect(409);
      await readBook(singles[0]);
      expect((await send(reader, 'get', '/reading/history.csv').expect(200)).text.trim().split('\r\n')).toHaveLength(1);

      const on = await send(reader, 'put', '/reading/preferences', { keepHistory: true }).expect(200);
      expect(on.body.items).toHaveLength(2);
    });

    it('can be cleared without touching the library’s loan records', async () => {
      const count = async () => (await db.query(`SELECT COUNT(*)::int AS n FROM "loans"`))[0].n;
      const before = await count();
      const cleared = await send(reader, 'delete', '/reading/history').expect(200);
      expect(cleared.body).toMatchObject({ keepHistory: true, items: [], years: [cleared.body.currentYear] });
      expect(await count()).toBe(before);
    });
  });

  it('forgets who borrowed old settled loans, unless they keep their history', async () => {
    const old = async (user: TestUser, copy: Copy, years: number) => {
      const { loanId } = await checkout(user, copy);
      await giveBack(copy);
      await setLoan(loanId, `"returned_at" = NOW() - INTERVAL '${years} years 1 day'`);
      return loanId;
    };
    const borrower = async (loanId: string) =>
      (await db.query(`SELECT "reader_user_id" FROM "loans" WHERE "loan_id" = $1`, [loanId]))[0].reader_user_id;
    const sweepPrivacy = () => fx.app.get(JobsSchedulerService).sweepAllLibraries('LOAN_PRIVACY_SWEEP', [fx.orgId]);
    const [a] = singles;

    const kept = await old(fx.readerA, a, 3);
    const recent = await old(fx.readerB, a, 1);
    const owing = await old(fx.readerB, a, 3);
    const settled = await old(fx.readerB, a, 3);
    await db.query(
      `INSERT INTO "fines" ("library_id", "reader_user_id", "loan_id", "fine_type", "amount", "outstanding_amount")
       VALUES ($1, $2, $3, 'MANUAL_CHARGE', 20, 20)`,
      [fx.lib1, fx.readerB.userId, owing],
    );
    await send(fx.readerB, 'put', '/reading/preferences', { keepHistory: false }).expect(200);
    expect(await sweepPrivacy()).toMatchObject({ ran: 2, failed: 0 });

    expect(await borrower(kept)).toBe(fx.readerA.userId);
    expect(await borrower(recent)).toBe(fx.readerB.userId);
    expect(await borrower(owing)).toBe(fx.readerB.userId);
    expect(await borrower(settled)).toBeNull();

    // Desk lists and exports still work with a borrower-less loan in them.
    const loans = await send(fx.librarian, 'get', '/circulation/loans?limit=100').expect(200);
    expect(loans.body.items.find((l: any) => l.loanId === settled).readerUserId).toBeNull();
    await send(fx.owner, 'get', '/reports/loans.csv').expect(200);
  });

  it('finds books that are new to the branch', async () => {
    const total = async () => (await send(fx.readerA, 'get', '/catalog?addedWithinDays=30&limit=100').expect(200)).body.total;
    const before = await total();
    await db.query(
      `UPDATE "book_copies" SET "created_at" = NOW() - INTERVAL '60 days'
       WHERE "edition_id" IN (SELECT "edition_id" FROM "book_editions" WHERE "book_id" = $1)`,
      [singles[0].bookId],
    );
    expect(await total()).toBe(before - 1);
  });
});
