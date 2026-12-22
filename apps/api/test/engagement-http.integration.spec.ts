/** Notes, the year in review, volunteer shifts, seat counts and overdue messages, over HTTP. */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { SaveShiftRequest, SeatsDto } from '@library/contracts';
import { YearReviewService } from '../src/modules/reading/year-review.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

const day = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date(Date.now() + days * 86_400_000));

describe('Notes, year in review, shifts, seats and overdue messages over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let copies: { copyId: string; barcode: string; bookId: string; title: string }[];

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const loan = (user: TestUser, i: number, outAt: string, backAt: string | null) =>
    db.query(
      `INSERT INTO "loans" ("library_id", "copy_id", "reader_user_id", "checked_out_by_user_id", "checked_out_at", "due_at", "returned_at", "status", "policy_snapshot", "in_reader_history")
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + INTERVAL '14 days', $6, $7, '{}', $8)`,
      [fx.lib1, copies[i].copyId, user.userId, fx.librarian.userId, outAt, backAt, backAt ? 'RETURNED' : 'ACTIVE', !!backAt],
    );

  beforeAll(async () => {
    fx = await createHttpFixture('engage');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    await fx.seedDemo(fx.lib1);
    copies = await db.query(
      `SELECT DISTINCT ON (b."title") c."copy_id" AS "copyId", c."barcode", b."book_id" AS "bookId", b."title"
       FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
       WHERE c."library_id" = $1 AND c."status" = 'AVAILABLE' ORDER BY b."title"`,
      [fx.lib1],
    );
  }, 60_000);
  afterAll(() => fx?.teardown(), 60_000);

  describe('quotes and notes', () => {
    const add = (user: TestUser, body: object) => send(user, 'post', '/book-notes', { bookId: copies[0].bookId, kind: 'NOTE', body: 'Loved it', page: '', ...body });

    it('belong to one reader only', async () => {
      const note = (await add(fx.readerA, { kind: 'QUOTE', body: 'So it goes, "they" said.', page: '12' }).expect(201)).body;
      expect(note).toMatchObject({ bookTitle: copies[0].title, kind: 'QUOTE', page: '12' });
      await add(fx.readerA, { bookId: copies[1].bookId }).expect(201);
      const list = async (user: TestUser, q = '') => (await send(user, 'get', `/book-notes${q}`).expect(200)).body;
      expect(await list(fx.readerA)).toHaveLength(2);
      expect(await list(fx.readerA, `?bookId=${copies[1].bookId}`)).toHaveLength(1);
      expect(await list(fx.readerB)).toEqual([]);
      expect(await list(fx.owner)).toEqual([]);
      const change = { kind: 'NOTE', body: 'Changed', page: '' };
      await send(fx.readerB, 'put', `/book-notes/${note.noteId}`, change).expect(404);
      await send(fx.readerB, 'delete', `/book-notes/${note.noteId}`).expect(204);
      expect(await list(fx.readerA)).toHaveLength(2);
      expect((await send(fx.readerA, 'put', `/book-notes/${note.noteId}`, { ...change, body: '=1+1' }).expect(200)).body.body).toBe('=1+1');
      await add(fx.readerA, { body: '  ' }).expect(400);
      await add(fx.readerA, { bookId: randomUUID() }).expect(404);
    });

    it('can be taken along as a table or as text', async () => {
      const csv = (await send(fx.readerA, 'get', '/book-notes/export?format=csv').expect(200)).text;
      expect(csv).toContain('Loved it');
      expect(csv).not.toMatch(/(^|,)"?=1\+1/m); // a spreadsheet must not run it
      const txt = await send(fx.readerA, 'get', '/book-notes/export?format=txt').expect(200);
      expect(txt.headers['content-disposition']).toContain('my-quotes-and-notes.txt');
      expect(txt.text).toContain(copies[1].title);
      await send(fx.readerA, 'get', '/book-notes/export?format=exe').expect(400);
    });

    it('are offered when a book comes back', async () => {
      await send(fx.librarian, 'post', '/circulation/checkout', { barcode: copies[0].barcode, readerUserId: fx.readerB.userId }).expect(201);
      await send(fx.librarian, 'post', '/circulation/return', { barcode: copies[0].barcode });
      const [news] = await db.query(`SELECT "body", "payload" FROM "notifications" WHERE "user_id" = $1 AND "event_type" = 'LOAN_RETURNED'`, [fx.readerB.userId]);
      expect(news.body).toContain('quote or note');
      expect(news.payload.bookId).toBe(copies[0].bookId);
      await db.query(`DELETE FROM "loans"`);
    });
  });

  describe('the year in review', () => {
    const review = (user: TestUser, now: string, year?: number) => fx.app.get(YearReviewService).get(fx.orgId, fx.lib1, user.userId, year, new Date(now));

    beforeAll(async () => {
      for (const [i, back] of [[0, '2025-03-10'], [1, '2025-03-20'], [2, '2025-07-01'], [0, '2025-08-01'], [3, '2026-02-01']] as const) {
        await loan(fx.readerA, i, '2025-01-01T10:00:00Z', `${back}T10:00:00Z`);
      }
      await db.query(`UPDATE "book_editions" SET "page_count" = CASE "book_id" WHEN $1 THEN 300 WHEN $2 THEN 800 END WHERE "book_id" IN ($1, $2)`, [copies[0].bookId, copies[1].bookId]);
      await db.query(`INSERT INTO "reviews" ("user_id", "book_id", "rating", "title", "body") VALUES ($1, $2, 5, 'a', 'b'), ($1, $3, 3, 'a', 'b')`, [
        fx.readerA.userId, copies[2].bookId, copies[0].bookId,
      ]);
    });

    it('counts each book once and finds the longest, the favourite and the busiest month', async () => {
      const r = await review(fx.readerA, '2026-06-01T10:00:00Z');
      expect(r).toMatchObject({
        year: 2025, years: [2025], books: 3,
        longest: { title: copies[1].title, pages: 800 }, favourite: { title: copies[2].title, rating: 5 }, busiestMonth: { month: 3, books: 2 },
      });
      expect(r.topAuthors.length).toBe(3);
    });

    it('is there for the current year only from December', async () => {
      expect((await review(fx.readerA, '2026-11-30T10:00:00Z')).years).toEqual([2025]);
      expect((await review(fx.readerA, '2026-12-01T10:00:00Z')).years).toEqual([2026, 2025]);
      await expect(review(fx.readerA, '2026-06-01T10:00:00Z', 2026)).rejects.toThrow('no review of 2026');
      await expect(review(fx.readerB, '2026-06-01T10:00:00Z', 2025)).rejects.toThrow();
      expect((await review(fx.readerB, '2026-06-01T10:00:00Z')).books).toBe(0);
    });

    it('is announced once, in December, and not to those without a history', async () => {
      const announce = (at: string) => fx.app.get(YearReviewService).announce(fx.orgId, fx.lib1, new Date(at));
      await loan(fx.readerB, 1, '2026-01-01T10:00:00Z', '2026-02-01T10:00:00Z');
      await send(fx.readerB, 'put', '/reading/preferences', { keepHistory: false }).expect(200);
      expect(await announce('2026-11-20T10:00:00Z')).toEqual({ announced: 0 });
      expect(await announce('2026-12-05T20:00:00Z')).toEqual({ announced: 0 }); // night
      expect(await announce('2026-12-05T10:00:00Z')).toEqual({ announced: 1 });
      expect(await announce('2026-12-06T10:00:00Z')).toEqual({ announced: 0 });
      expect((await review(fx.readerB, '2026-12-05T10:00:00Z')).years).toEqual([]);
    });
  });

  describe('volunteer shifts', () => {
    const shift: SaveShiftRequest = { title: 'Desk help', notes: '', date: day(2), startTime: '10:00', endTime: '12:30', places: 1 };
    const add = async (change: Partial<SaveShiftRequest> = {}) => (await send(fx.librarian, 'post', '/shifts', { ...shift, ...change }).expect(201)).body.shiftId as string;
    const ask = (user: TestUser, id: string) => send(user, 'post', `/shifts/${id}/signup`);
    const answer = (by: TestUser, id: string, who: TestUser, body: object) => send(by, 'post', `/shifts/${id}/people/${who.userId}`, body);
    const list = async (user: TestUser) => (await send(user, 'get', '/shifts').expect(200)).body;
    const begin = (id: string) => db.query(`UPDATE "volunteer_shifts" SET "starts_at" = NOW() - INTERVAL '3 hours', "ends_at" = NOW() - INTERVAL '30 minutes' WHERE "shift_id" = $1`, [id]);

    it('are asked for, approved up to the number needed, and counted once confirmed', async () => {
      const id = await add();
      await ask(fx.readerA, id).expect(204);
      await ask(fx.readerA, id).expect(409);
      await ask(fx.readerB, id).expect(204);
      await answer(fx.librarian, id, fx.readerA, { status: 'APPROVED' }).expect(204);
      await answer(fx.librarian, id, fx.readerB, { status: 'APPROVED' }).expect(409); // one is enough
      await answer(fx.librarian, id, fx.readerB, { status: 'DECLINED' }).expect(204);
      await ask(fx.readerB, id).expect(409);
      const [seen] = (await list(fx.readerA)).shifts;
      expect(seen).toMatchObject({ mine: 'APPROVED', approved: 1 });
      expect(seen.people).toBeUndefined(); // names are for staff
      expect((await list(fx.librarian)).shifts[0].people).toHaveLength(2);

      await answer(fx.librarian, id, fx.readerA, { attended: true }).expect(409); // not yet
      await begin(id);
      await answer(fx.librarian, id, fx.readerB, { attended: true }).expect(409); // was declined
      await answer(fx.librarian, id, fx.readerA, { attended: true }).expect(204);
      expect((await list(fx.readerA)).myHours).toMatchObject({ shifts: 1, hours: 2.5 });
      expect((await list(fx.readerB)).myHours).toBeNull();
      expect((await send(fx.librarian, 'get', '/shifts/volunteers').expect(200)).body).toMatchObject([{ userId: fx.readerA.userId, hours: 2.5 }]);
      await answer(fx.librarian, id, fx.readerA, { attended: false }).expect(204);
      expect((await list(fx.readerA)).myHours).toBeNull();
    });

    it('nobody confirms their own hours, and cancelling tells everyone', async () => {
      const id = await add({ places: 3 });
      await ask(fx.librarian, id).expect(204);
      await answer(fx.librarian, id, fx.librarian, { status: 'APPROVED' }).expect(204);
      await begin(id);
      await answer(fx.librarian, id, fx.librarian, { attended: true }).expect(403);
      await answer(fx.admin, id, fx.librarian, { attended: true }).expect(204);

      const other = await add({ title: 'Called off' });
      await ask(fx.readerA, other).expect(204);
      await send(fx.librarian, 'post', `/shifts/${other}/cancel`).expect(204);
      expect((await list(fx.readerA)).shifts).toMatchObject([{ title: 'Called off', cancelled: true }]);
      expect((await list(fx.readerB)).shifts).toEqual([]);
      const news = await db.query(`SELECT 1 FROM "notifications" WHERE "user_id" = $1 AND "event_type" = 'SHIFT_CANCELLED'`, [fx.readerA.userId]);
      expect(news).toHaveLength(1);
      await send(fx.librarian, 'post', '/shifts', { ...shift, endTime: '09:00' }).expect(400);
      await send(fx.readerA, 'post', '/shifts', shift).expect(403);
    });
  });

  describe('seat counts', () => {
    const room = { roomId: randomUUID(), name: 'Quiet room', seats: 2 };
    const save = (body: object) => send(fx.owner, 'put', '/seats/settings', body);
    const tap = async (change: number): Promise<number> => (await send(fx.librarian, 'post', `/seats/${room.roomId}`, { change }).expect(200)).body.rooms[0].taken;

    it('are off until switched on, and stay between empty and full', async () => {
      expect((await send(fx.readerA, 'get', '/seats').expect(200)).body).toEqual({ enabled: false, open: true, rooms: [] });
      await send(fx.librarian, 'post', `/seats/${room.roomId}`, { change: 1 }).expect(404);
      await save({ enabled: true, rooms: [] }).expect(400);
      await save({ enabled: true, rooms: [room] }).expect(200);
      expect(await tap(-1)).toBe(0);
      expect([await tap(1), await tap(1), await tap(1), await tap(-1)]).toEqual([1, 2, 2, 1]);
      await send(fx.readerA, 'post', `/seats/${room.roomId}`, { change: 1 }).expect(403);
      await send(fx.librarian, 'post', `/seats/${room.roomId}`, { change: 5 }).expect(400);
      await Promise.all([tap(-1), save({ enabled: true, rooms: [{ ...room, seats: 50 }] })]);
      await Promise.all(Array.from({ length: 10 }, () => tap(1)));
      expect((await send(fx.readerA, 'get', '/seats').expect(200)).body.rooms[0].taken).toBe(10);
    });

    it('start again the next day', async () => {
      await db.query(`UPDATE "seat_counts" SET "day" = "day" - 1`);
      const seats: SeatsDto = (await send(fx.readerA, 'get', '/seats').expect(200)).body;
      expect(seats.rooms[0].taken).toBe(0);
      expect(await tap(1)).toBe(1);
    });
  });

  describe('a message about overdue books', () => {
    const post = (user = fx.librarian) => send(user, 'post', '/overdue-broadcast', { message: 'Please bring them back.' });

    it('shows who gets it first, goes to each reader once, and only once a day', async () => {
      await db.query(`DELETE FROM "loans"`);
      await post().expect(409); // nobody
      await loan(fx.readerA, 0, '2026-01-01T10:00:00Z', null);
      await loan(fx.readerA, 1, '2026-01-01T10:00:00Z', null);
      await loan(fx.readerB, 2, '2026-01-01T10:00:00Z', null);
      await loan(fx.readerB, 3, new Date().toISOString(), null); // not due yet
      await send(fx.readerB, 'put', '/notifications/preferences', { dueDateReminders: false }).expect(200);
      expect((await send(fx.librarian, 'get', '/overdue-broadcast').expect(200)).body).toEqual({ recipients: 2, books: 3, sentToday: false, recent: [] });
      await post(fx.readerA).expect(403);

      const results = await Promise.all([post(), post(fx.owner)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const sent = await db.query(
        `SELECT n."user_id" AS "user", n."body", (SELECT COUNT(*)::int FROM "notification_deliveries" d WHERE d."notification_id" = n."notification_id" AND d."channel" = 'EMAIL') AS "emails"
         FROM "notifications" n WHERE n."event_type" = 'LOAN_OVERDUE_MESSAGE'`,
      );
      expect(sent).toHaveLength(2);
      const to = (u: TestUser) => sent.find((s: { user: string }) => s.user === u.userId);
      expect(to(fx.readerA)).toMatchObject({ emails: 1 });
      expect(to(fx.readerA).body).toContain(copies[1].title);
      expect(to(fx.readerB)).toMatchObject({ emails: 0 }); // no reminders by email
      expect(to(fx.readerB).body).not.toContain(copies[3].title);
      expect((await send(fx.librarian, 'get', '/overdue-broadcast').expect(200)).body).toMatchObject({ sentToday: true, recent: [{ recipients: 2 }] });
      await db.query(`UPDATE "overdue_broadcasts" SET "sent_on" = "sent_on" - 1`);
      await post().expect(201);
    });
  });
});
