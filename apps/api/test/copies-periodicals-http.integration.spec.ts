/** Reference-only copies, shelf pages, magazines and newspapers, donations and blind dates, over HTTP. */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { PeriodicalDto, SavePeriodicalRequest } from '@library/contracts';
import { BookLookupService } from '../src/modules/catalog/book-lookup.service';
import { PeriodicalsService } from '../src/modules/periodicals/periodicals.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

const day = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date(Date.now() + days * 86_400_000));

describe('Copies, periodicals, donations and blind dates over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let shelf: string;

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  /** A book with copies here; answers with its ids and barcodes. */
  const addBook = async (title: string, copies = 1, more: object = {}) => {
    const res = await send(fx.librarian, 'post', '/catalog/import', { rows: [{ title, authors: [`${title} Author`], copies, ...more }], findCovers: false }).expect(200);
    expect(res.body.results[0].message).toBeUndefined();
    const { bookId, barcodes } = res.body.results[0];
    const [{ editionId }] = await db.query(`SELECT "edition_id" AS "editionId" FROM "book_editions" WHERE "book_id" = $1`, [bookId]);
    const ids: string[] = (await db.query(`SELECT "copy_id" AS "id" FROM "book_copies" WHERE "library_id" = $1 AND "barcode" = ANY($2) ORDER BY "barcode"`, [fx.lib1, barcodes])).map(
      (c: { id: string }) => c.id,
    );
    return { bookId: bookId as string, editionId: editionId as string, barcodes: barcodes as string[], copyIds: ids };
  };
  const setReference = (copyIds: string[], referenceOnly: boolean) => send(fx.librarian, 'post', '/inventory/batch', { copyIds, referenceOnly });
  const borrow = (user: TestUser, barcode: string) => send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: user.userId });
  const giveBack = (barcode: string, body: object = {}) => send(fx.librarian, 'post', '/circulation/return', { barcode, ...body }).expect((r) => expect(r.status).toBeLessThan(300));
  const reserve = (user: TestUser, editionId: string) => send(user, 'post', '/circulation/reservations', { editionId });
  const book = async (id: string) => (await send(fx.readerA, 'get', `/catalog/${id}`).expect(200)).body;

  beforeAll(async () => {
    fx = await createHttpFixture('copies');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    const lookups = Object.getPrototypeOf(fx.app.get(BookLookupService, { strict: false }));
    jest.spyOn(lookups, 'lookupIsbn').mockImplementation(async (...args: unknown[]) => ({
      isbn: args[0] as string, found: args[0] === '9780441172719', title: args[0] === '9780441172719' ? 'Dune' : undefined, authors: ['Frank Herbert'],
    }));
    const [{ id }] = await db.query(
      `WITH f AS (INSERT INTO "library_floors" ("library_id", "floor_number", "name") VALUES ($1, 1, 'Ground') RETURNING "floor_id")
       INSERT INTO "locations" ("library_id", "floor_id", "code", "name", "location_type") SELECT $1, "floor_id", 'F1-S1', 'Shelf 1', 'SHELF' FROM f RETURNING "location_id" AS "id"`,
      [fx.lib1],
    );
    shelf = id;
  }, 60_000);
  afterAll(async () => {
    jest.restoreAllMocks();
    await fx?.teardown();
  }, 60_000);

  describe('reference-only copies', () => {
    it('are never lent or reserved, whoever asks', async () => {
      const atlas = await addBook('Atlas');
      expect((await setReference(atlas.copyIds, true).expect(200)).body).toEqual({ updated: 1, unchanged: 0 });
      expect(await book(atlas.bookId)).toMatchObject({ availableCopies: 0, referenceCopies: 1, totalCopies: 1 });
      expect((await borrow(fx.readerA, atlas.barcodes[0]).expect(400)).text).toContain('read in the library');
      expect((await reserve(fx.readerA, atlas.editionId).expect(400)).text).toContain('read in the library');
      const found = (await send(fx.readerA, 'get', '/catalog?search=atlas&status=available').expect(200)).body;
      expect(found.total).toBe(0);
      await setReference(atlas.copyIds, false).expect(200);
      await borrow(fx.readerA, atlas.barcodes[0]).expect(201);
      await giveBack(atlas.barcodes[0]);
    });

    it('stay on the shelf when they come back, and go to who waits once lent again', async () => {
      const { bookId, editionId, barcodes, copyIds } = await addBook('Queue', 2);
      await borrow(fx.readerA, barcodes[0]).expect(201);
      await borrow(fx.owner, barcodes[1]).expect(201);
      await reserve(fx.readerB, editionId).expect(201);
      await setReference([copyIds[0]], true).expect(200);
      await giveBack(barcodes[0]);
      const status = async (i: number) => (await db.query(`SELECT "status" FROM "book_copies" WHERE "copy_id" = $1`, [copyIds[i]]))[0].status;
      expect(await status(0)).toBe('AVAILABLE');
      await setReference([copyIds[0]], false).expect(200);
      expect(await status(0)).toBe('ON_HOLD');
      await setReference([copyIds[0]], true).expect(409); // set aside for someone
      expect((await book(bookId)).availableCopies).toBe(0);
      await giveBack(barcodes[1]);
    });

    it('are suggested with a reason, until dismissed', async () => {
      const comic = await addBook('Tintin', 1, { category: 'Comics' });
      const thin = await addBook('Leaflet', 1, { pages: 20 });
      const thick = await addBook('Epic', 1, { pages: 900 });
      const worn = await addBook('Battered');
      for (const [from, to] of [['NEW', 'GOOD'], ['GOOD', 'MINOR_WEAR'], ['MINOR_WEAR', 'GOOD']]) {
        await db.query(
          `INSERT INTO "copy_history" ("library_id", "copy_id", "kind", "old_condition", "new_condition", "actor_user_id") VALUES ($1, $2, 'CONDITION', $3, $4, $5)`,
          [fx.lib1, worn.copyIds[0], from, to, fx.librarian.userId],
        );
      }
      const list = async () => (await send(fx.librarian, 'get', '/reference-suggestions').expect(200)).body;
      const why = async (id: string) => (await list()).items.find((i: { copyId: string }) => i.copyId === id)?.reasons;
      expect(await why(comic.copyIds[0])).toEqual(['SHORT']);
      expect(await why(thin.copyIds[0])).toEqual(['SHORT']);
      expect(await why(thick.copyIds[0])).toBeUndefined();
      expect(await why(worn.copyIds[0])).toBeUndefined(); // 30 points, below the usual 40

      const rules = (await list()).rules;
      await send(fx.librarian, 'put', '/reference-suggestions/rules', { ...rules, minScore: 30 }).expect(403);
      await send(fx.admin, 'put', '/reference-suggestions/rules', { ...rules, minScore: 30 }).expect(200);
      expect(await why(worn.copyIds[0])).toEqual(['WORN']); // got worse twice, better once
      await send(fx.librarian, 'post', `/reference-suggestions/${comic.copyIds[0]}/dismiss`).expect(204);
      expect(await why(comic.copyIds[0])).toBeUndefined();
      await db.query(`UPDATE "reference_dismissals" SET "until" = NOW()`);
      expect(await why(comic.copyIds[0])).toEqual(['SHORT']);
      await setReference(comic.copyIds, true).expect(200);
      expect(await why(comic.copyIds[0])).toBeUndefined();
      await send(fx.librarian, 'post', `/reference-suggestions/${randomUUID()}/dismiss`).expect(404);
    });

    it('are suggested when many wait for the only copy, or loans are very short', async () => {
      const wanted = await addBook('Wanted');
      await borrow(fx.owner, wanted.barcodes[0]).expect(201);
      const more = await Promise.all(['w1', 'w2', 'w3'].map((l) => fx.register(l)));
      for (const u of more) {
        await db.query(`INSERT INTO "reservations" ("library_id", "reader_user_id", "edition_id", "status") VALUES ($1, $2, $3, 'WAITLISTED')`, [fx.lib1, u.userId, wanted.editionId]);
      }
      const quick = await addBook('Quick', 1, { pages: 10 });
      for (let i = 0; i < 3; i++) {
        await borrow(fx.readerA, quick.barcodes[0]).expect(201);
        await giveBack(quick.barcodes[0]);
      }
      const { items } = (await send(fx.librarian, 'get', '/reference-suggestions').expect(200)).body;
      expect(items.find((i: any) => i.bookId === wanted.bookId)).toMatchObject({ reasons: ['DEMAND'], score: 40 });
      expect(items.find((i: any) => i.bookId === quick.bookId)).toMatchObject({ reasons: ['SHORT', 'QUICK'], score: 70 });
    });
  });

  it('a shelf’s page shows what belongs there, what is out, and real ratings', async () => {
    const rated = await addBook('Rated', 2);
    await db.query(`INSERT INTO "reviews" ("user_id", "book_id", "rating", "title", "body") VALUES ($1, $3, 5, 'a', 'b'), ($2, $3, 2, 'a', 'b')`, [
      fx.readerA.userId, fx.readerB.userId, rated.bookId,
    ]);
    await borrow(fx.readerA, rated.barcodes[0]).expect(201);
    const page = (await send(fx.readerB, 'get', `/shelves/${shelf}`).expect(200)).body;
    expect(page).toMatchObject({ code: 'F1-S1', floorName: 'Ground' });
    expect(page.books.find((b: any) => b.bookId === rated.bookId)).toMatchObject({ available: 1, onLoan: 1, rating: 3.5, reviewCount: 2 });
    expect(JSON.stringify(page)).not.toContain(fx.readerA.userId);
    await send(fx.owner, 'get', `/shelves/${shelf}`, undefined, fx.lib2).expect(404);
    await giveBack(rated.barcodes[0]);
  });

  describe('magazines and newspapers', () => {
    const weekly = (change: Partial<SavePeriodicalRequest> = {}): SavePeriodicalRequest => ({
      title: 'Frontline', kind: 'MAGAZINE', publisher: 'The Hindu Group', frequency: 'WEEKLY', nextDueOn: day(0), libraryOnly: true, archiveAfterMonths: null, shelfId: shelf, ...change,
    });
    const add = async (change: Partial<SavePeriodicalRequest>) => (await send(fx.librarian, 'post', '/periodicals', weekly(change)).expect(201)).body.periodicalId as string;
    const get = async (id: string): Promise<PeriodicalDto> => (await send(fx.librarian, 'get', '/periodicals').expect(200)).body.find((p: PeriodicalDto) => p.periodicalId === id);

    it('check in as copies in the catalog, and the next one is expected', async () => {
      const id = await add({});
      await send(fx.librarian, 'post', '/periodicals', weekly({ title: 'FRONTLINE' })).expect(409);
      const { barcodes } = (await send(fx.librarian, 'post', `/periodicals/${id}/issues`, { label: 'Week 1', copies: 2 }).expect(201)).body;
      expect(barcodes).toHaveLength(2);
      const now = await get(id);
      expect(now).toMatchObject({ nextDueOn: day(7), late: false, received: 1, missing: [], publisher: 'The Hindu Group' });
      const entry = await book(now.bookId);
      expect(entry).toMatchObject({ title: 'Frontline', referenceCopies: 2, availableCopies: 0, categories: [{ name: 'Magazines' }] });
      expect(entry.editions).toMatchObject([{ editionLabel: 'Week 1', format: 'Magazine', publicationDate: day(0) }]);
      await borrow(fx.readerA, barcodes[0]).expect(400);
    });

    it('are flagged when late, listed when missing, and still welcome afterwards', async () => {
      const id = await add({ title: 'Late Weekly', nextDueOn: day(-3), libraryOnly: false });
      expect((await get(id)).late).toBe(true);
      await send(fx.librarian, 'post', `/periodicals/${id}/missing`).expect(204);
      const { missing, late, nextDueOn } = await get(id);
      expect([missing.length, late, nextDueOn]).toEqual([1, false, day(4)]);
      const { barcodes } = (await send(fx.librarian, 'post', `/periodicals/${id}/issues`, { issueId: missing[0].issueId, label: 'Found', copies: 1 }).expect(201)).body;
      expect(await get(id)).toMatchObject({ missing: [], received: 1, nextDueOn: day(4) });
      await send(fx.librarian, 'post', `/periodicals/${id}/issues`, { issueId: missing[0].issueId, label: 'Again', copies: 1 }).expect(409);
      await borrow(fx.readerA, barcodes[0]).expect(201); // back issues of this one are lent
    });

    it('put old issues away, but wait for one that is out', async () => {
      const id = await add({ title: 'Old Daily', kind: 'NEWSPAPER', frequency: 'DAILY', nextDueOn: day(-90), libraryOnly: false, archiveAfterMonths: 1 });
      const [first, second] = [await send(fx.librarian, 'post', `/periodicals/${id}/issues`, { label: 'One', copies: 1 }), await send(fx.librarian, 'post', `/periodicals/${id}/issues`, { label: 'Two', copies: 1 })].map((r) => r.body.barcodes[0]);
      await borrow(fx.readerB, second).expect(201);
      const sweep = () => fx.app.get(PeriodicalsService).archiveOld(fx.orgId, fx.lib1);
      expect(await sweep()).toEqual({ copiesWithdrawn: 1 });
      const { bookId } = await get(id);
      expect((await book(bookId)).editions.map((e: any) => e.editionLabel)).toEqual(['Two']);
      await giveBack(second);
      expect(await sweep()).toEqual({ copiesWithdrawn: 1 });
      expect((await book(bookId)).editions).toEqual([]);
      const [{ status }] = await db.query(`SELECT "status" FROM "book_copies" WHERE "barcode" = $1`, [first]);
      expect(status).toBe('WITHDRAWN');
      await send(fx.librarian, 'post', `/periodicals/${id}/end`).expect(204);
      expect(await get(id)).toBeUndefined();
      expect(await add({ title: 'Old Daily', kind: 'NEWSPAPER' })).toBe(id); // taken again
    });

    it('need a shelf of this library', async () => {
      await send(fx.librarian, 'post', '/periodicals', weekly({ title: 'Nowhere', shelfId: randomUUID() })).expect(400);
      await send(fx.readerA, 'get', '/periodicals').expect(403);
    });
  });

  describe('donations', () => {
    const offer = (user: TestUser, body: object) => send(user, 'post', '/donations', { condition: 'GOOD', message: '', showName: true, ...body });
    const mine = async (user: TestUser) => (await send(user, 'get', '/donations/mine').expect(200)).body;
    const all = async () => (await send(fx.librarian, 'get', '/donations').expect(200)).body;

    it('go from an offer by ISBN to the shelf, with thanks', async () => {
      await offer(fx.readerA, { isbn: '978-0-441-17271-9' }).expect(204);
      const [given] = await mine(fx.readerA);
      expect(given).toMatchObject({ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719', status: 'OFFERED' });
      expect((await all())[0]).toMatchObject({ donorName: expect.stringContaining('readera'), alreadyHere: 0 });
      await send(fx.librarian, 'post', `/donations/${given.donationId}/decide`, { accept: true, note: '' }).expect(204);
      await send(fx.librarian, 'post', `/donations/${given.donationId}/decide`, { accept: true, note: '' }).expect(409);

      const dune = await addBook('Dune', 1, { isbn: '9780441172719', donationId: given.donationId });
      expect((await mine(fx.readerA))[0]).toMatchObject({ status: 'RECEIVED', bookId: dune.bookId });
      const entry = await book(dune.bookId);
      expect(entry.donors).toEqual([expect.stringContaining('readera')]);
      expect(entry.editions[0].copies[0].condition).toBe('GOOD');
      const news = await db.query(`SELECT "event_type" AS "type" FROM "notifications" WHERE "user_id" = $1 AND "event_type" LIKE 'DONATION%' ORDER BY "created_at"`, [fx.readerA.userId]);
      expect(news.map((n: { type: string }) => n.type)).toEqual(['DONATION_ACCEPTED', 'DONATION_RECEIVED']);
      await send(fx.readerA, 'delete', `/donations/${given.donationId}`).expect(409);
    });

    it('can be declined with a reason, taken back, and kept nameless', async () => {
      await offer(fx.readerB, { title: 'Old Encyclopedia', showName: false }).expect(204);
      const [{ donationId }] = await mine(fx.readerB);
      await send(fx.librarian, 'post', `/donations/${donationId}/decide`, { accept: false, note: '' }).expect(400);
      await send(fx.readerA, 'delete', `/donations/${donationId}`).expect(409); // somebody else's
      await send(fx.librarian, 'post', `/donations/${donationId}/decide`, { accept: true, note: '' }).expect(204);
      const quiet = await addBook('Old Encyclopedia', 1, { donationId });
      expect((await book(quiet.bookId)).donors).toEqual([]);

      await offer(fx.readerB, { title: 'Second Thoughts' }).expect(204);
      const [again] = await mine(fx.readerB);
      await send(fx.readerB, 'delete', `/donations/${again.donationId}`).expect(204);
      await offer(fx.readerB, {}).expect(400);
      await offer(fx.readerB, { isbn: '123' }).expect(400);
      await offer(fx.readerB, { title: 'X', condition: 'DAMAGED' }).expect(400);
    });
  });

  describe('blind dates', () => {
    const add = (barcode: string, teaser = 'A desert, a prophecy and very large worms.', genre = 'Adventure') => send(fx.librarian, 'post', '/blind-dates', { barcode, teaser, genre });
    const seen = async () => (await send(fx.readerA, 'get', '/blind-dates').expect(200)).body;

    it('show readers only the teaser, until someone borrows it', async () => {
      const secret = await addBook('Secret Garden');
      await add(secret.barcodes[0], 'It is the Secret Garden, obviously.').expect(400);
      await add(secret.barcodes[0], 'By secret garden author, no less.').expect(400);
      const { number } = (await add(secret.barcodes[0]).expect(201)).body;
      await add(secret.barcodes[0]).expect(409);
      const [date] = await seen();
      expect(date).toEqual({ blindDateId: expect.any(String), number, teaser: expect.any(String), genre: 'Adventure' });
      expect((await send(fx.librarian, 'get', '/blind-dates/all').expect(200)).body).toMatchObject([{ bookTitle: 'Secret Garden', shown: true }]);
      await send(fx.readerA, 'get', '/blind-dates/all').expect(403);

      const loanId = (await borrow(fx.readerA, secret.barcodes[0]).expect(201)).body.loanId;
      expect(await seen()).toEqual([]);
      await send(fx.librarian, 'post', `/circulation/loans/${loanId}/undo-checkout`).expect((r) => expect(r.status).toBeLessThan(300));
      expect(await seen()).toHaveLength(1);
      await borrow(fx.readerA, secret.barcodes[0]).expect(201);
      await giveBack(secret.barcodes[0]);
      expect(await seen()).toEqual([]); // it has been unwrapped
    });

    it('need a copy that can be lent, and can be taken off again', async () => {
      const here = await addBook('Only Here');
      await setReference(here.copyIds, true).expect(200);
      await add(here.barcodes[0]).expect(409);
      await add('NOPE').expect(404);
      await setReference(here.copyIds, false).expect(200);
      await add(here.barcodes[0]).expect(201);
      const [date] = await seen();
      await send(fx.librarian, 'delete', `/blind-dates/${date.blindDateId}`).expect(204);
      expect(await seen()).toEqual([]);
    });
  });
});
