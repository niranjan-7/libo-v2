/** Real ratings, trends, desk options and people's own preferences, over HTTP. */
import { DataSource } from 'typeorm';
import { TrendsDto } from '@library/contracts';
import { TrendsService } from '../src/modules/reports/trends.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

describe('Ratings, trends, desk options and preferences over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let copies: { copyId: string; bookId: string; editionId: string; title: string }[];

  const send = (user: TestUser, method: 'get' | 'put', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    fx = await createHttpFixture('insight');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    await fx.seedDemo(fx.lib1);
    copies = await db.query(
      `SELECT DISTINCT ON (b."title") c."copy_id" AS "copyId", b."book_id" AS "bookId", e."edition_id" AS "editionId", b."title"
       FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id") WHERE c."library_id" = $1 ORDER BY b."title"`,
      [fx.lib1],
    );
  }, 60_000);
  afterAll(() => fx?.teardown(), 60_000);

  it('ratings come from published reviews, and are missing without any', async () => {
    await db.query(
      `INSERT INTO "reviews" ("user_id", "book_id", "rating", "title", "body", "status")
       VALUES ($1, $4, 5, 'a', 'b', 'PUBLISHED'), ($2, $4, 2, 'a', 'b', 'PUBLISHED'), ($3, $4, 1, 'a', 'b', 'HIDDEN')`,
      [fx.readerA.userId, fx.readerB.userId, fx.owner.userId, copies[0].bookId],
    );
    const { items } = (await send(fx.readerA, 'get', '/catalog?limit=50').expect(200)).body;
    const of = (id: string) => items.find((b: { bookId: string }) => b.bookId === id);
    expect(of(copies[0].bookId)).toMatchObject({ averageRating: 3.5, reviewCount: 2 });
    expect(of(copies[1].bookId)).toMatchObject({ averageRating: null, reviewCount: 0 });
    expect((await send(fx.readerA, 'get', `/catalog/${copies[0].bookId}`).expect(200)).body).toMatchObject({ averageRating: 3.5, reviewCount: 2 });
  });

  describe('trends', () => {
    // 1 December 2026 is a Tuesday; 19:00 UTC is already Wednesday 00:30 in Kolkata.
    const now = new Date('2026-12-15T06:00:00Z');
    const loan = (i: number, out: string, back: string | null) =>
      db.query(
        `INSERT INTO "loans" ("library_id", "copy_id", "reader_user_id", "checked_out_by_user_id", "checked_out_at", "due_at", "returned_at", "status", "policy_snapshot")
         VALUES ($1, $2, $3, $3, $4, $4, $5, $6, '{}')`,
        [fx.lib1, copies[i].copyId, fx.readerA.userId, out, back, back ? 'RETURNED' : 'ACTIVE'],
      );
    let trends: TrendsDto;

    beforeAll(async () => {
      await loan(0, '2025-12-31T17:00:00Z', '2026-01-10T06:00:00Z'); // December 2025 here: too old
      await loan(0, '2025-12-31T19:00:00Z', '2026-01-20T06:00:00Z'); // already January 2026 in Kolkata
      await loan(1, '2026-11-10T05:00:00Z', '2026-12-01T19:00:00Z');
      await loan(1, '2026-12-08T05:10:00Z', null);
      for (const [amount, left, status] of [[100, 0, 'PAID'], [60, 40, 'PARTIALLY_PAID'], [40, 40, 'UNPAID'], [200, 0, 'WAIVED']]) {
        await db.query(
          `INSERT INTO "fines" ("library_id", "reader_user_id", "fine_type", "amount", "outstanding_amount", "status", "created_at") VALUES ($1, $2, 'DAMAGE_FEE', $3, $4, $5, '2026-11-01')`,
          [fx.lib1, fx.readerA.userId, amount, left, status],
        );
      }
      for (const [i, days] of [[0, 2], [1, 4], [2, 9]]) {
        await db.query(
          `INSERT INTO "reservations" ("library_id", "reader_user_id", "edition_id", "status", "created_at", "ready_at")
           VALUES ($1, $2, $3, 'FULFILLED', '2026-11-05T06:00:00Z'::timestamptz - make_interval(hours => 24 * $4::int), '2026-11-05T06:00:00Z')`,
          [fx.lib1, fx.readerB.userId, copies[i].editionId, days],
        );
      }
      trends = await fx.app.get(TrendsService).get(fx.orgId, fx.lib1, now);
    });

    it('count twelve months by the library’s own calendar', () => {
      expect(trends.months.map((m) => m.month)).toEqual([
        '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
      ]);
      expect(trends.months.map((m) => m.loans)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    });

    it('find the busy hours, of checkouts and returns', () => {
      expect(trends.busiest).toEqual([
        { weekday: 2, hour: 10, count: 2 }, // two Tuesday mornings
        { weekday: 3, hour: 0, count: 1 },
      ]);
    });

    it('show what became of fines, how long holds take, and which genres are read', () => {
      expect(trends.fines).toEqual({ charged: 400, collected: 120, waived: 200 });
      expect(trends.holds).toEqual({ ready: 3, medianDays: 4 });
      expect(trends.months.find((m) => m.month === '2026-11')!.holdDays).toBe(4);
      expect(trends.months.find((m) => m.month === '2026-10')!.holdDays).toBeNull();
      expect(trends.genres.reduce((sum, g) => sum + g.loans, 0)).toBeGreaterThanOrEqual(3);
    });

    it('are counted again only after an hour', async () => {
      await loan(2, '2026-12-14T05:00:00Z', null);
      const later = (minutes: number) => fx.app.get(TrendsService).get(fx.orgId, fx.lib1, new Date(now.getTime() + minutes * 60_000));
      expect((await later(59)).months[11].loans).toBe(1);
      expect((await later(61)).months[11].loans).toBe(2);
    });

    it('are for people who may see reports, and work for a library with nothing in it', async () => {
      await send(fx.readerA, 'get', '/trends').expect(403);
      const empty = (await send(fx.owner, 'get', '/trends', undefined, fx.lib2).expect(200)).body;
      expect(empty).toMatchObject({ busiest: [], genres: [], fines: { charged: 0, collected: 0, waived: 0 }, holds: { ready: 0, medianDays: null } });
      expect(empty.months).toHaveLength(12);
    });
  });

  it('receipts and the tour are a library’s choice, made by its admins', async () => {
    const usual = { receipts: 'NEVER', paper: 'THERMAL_80', showLogo: true, footer: '', tour: true };
    expect((await send(fx.readerA, 'get', '/desk-options').expect(200)).body).toEqual(usual);
    const changed = { receipts: 'ASK', paper: 'A4', showLogo: false, footer: ' See you soon ', tour: false };
    await send(fx.librarian, 'put', '/desk-options', changed).expect(403);
    expect((await send(fx.admin, 'put', '/desk-options', changed).expect(200)).body).toEqual({ ...changed, footer: 'See you soon' });
    await send(fx.admin, 'put', '/desk-options', { ...changed, paper: 'A5' }).expect(400);
    expect((await send(fx.owner, 'get', '/desk-options', undefined, fx.lib2).expect(200)).body).toEqual(usual);
  });

  it('preferences are kept per person, and one change leaves the others alone', async () => {
    const prefs = (user: TestUser, body?: object) => {
      const req = fx.api()[body ? 'put' : 'get']('/api/v1/account/preferences').set(fx.auth(user));
      return body ? req.send(body) : req;
    };
    expect((await prefs(fx.readerA).expect(200)).body).toEqual({});
    await prefs(fx.readerA, { theme: 'system', shortcuts: { checkout: 'Alt+C', return: null } }).expect(200);
    expect((await prefs(fx.readerA, { toursDone: ['reader'] }).expect(200)).body).toEqual({
      theme: 'system', shortcuts: { checkout: 'Alt+C', return: null }, toursDone: ['reader'],
    });
    expect((await prefs(fx.readerB).expect(200)).body).toEqual({});
    for (const wrong of [{ theme: 'pink' }, { shortcuts: { checkout: 'Enter' } }, { toursDone: ['x'] }]) await prefs(fx.readerA, wrong).expect(400);
    expect((await prefs(fx.readerA, { other: 1 }).expect(200)).body).not.toHaveProperty('other');
    await fx.api().get('/api/v1/account/preferences').expect(401);
  });
});
