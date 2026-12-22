/** Catalog search (ranking, typos, filters, suggestions) and copies at other branches, over HTTP. */
import { DataSource } from 'typeorm';
import { CatalogImportRow, CatalogSearchResponse } from '@library/contracts';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { SavedSearchesService } from '../src/modules/reading/saved-searches.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

describe('Discovery over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const search = async (query: Record<string, string | number>, lib = fx.lib1): Promise<CatalogSearchResponse> =>
    (await fx.api().get(fx.libPath(fx.orgId, lib, '/catalog')).query(query).set(fx.auth(fx.owner)).expect(200)).body;
  const titles = async (query: Record<string, string | number>) => (await search(query)).items.map((b) => b.title);
  const addBooks = async (rows: Partial<CatalogImportRow>[], lib = fx.lib1) => {
    const res = await send(fx.owner, 'post', '/catalog/import', { rows: rows.map((r) => ({ authors: [], copies: 1, ...r })), findCovers: false }, lib).expect(200);
    for (const r of res.body.results) expect(r.status).not.toBe('error');
  };
  const idOf = async (title: string) => (await db.query(`SELECT "book_id" AS "id" FROM "books" WHERE "title" = $1`, [title]))[0].id as string;

  beforeAll(async () => {
    fx = await createHttpFixture('discover');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    await db.query(
      `WITH f AS (INSERT INTO "library_floors" ("library_id", "floor_number", "name") SELECT "library_id", 1, 'Ground' FROM "libraries" RETURNING *)
       INSERT INTO "locations" ("library_id", "floor_id", "code", "name", "location_type") SELECT "library_id", "floor_id", 'F1-RA-S1', 'Shelf 1', 'SHELF' FROM f`,
    );
    await addBooks([
      { title: 'The Midnight Library', authors: ['Matt Haig'], category: 'Fiction', isbn: '9780525559474', publicationYear: 2020 },
      { title: 'Library', authors: ['Ann Other'], category: 'Nonfiction', publicationYear: 1998 },
      { title: 'Stories from the Sea', authors: ['Gabriel García Márquez'], category: 'Fiction', publicationYear: 1955, synopsis: 'A sailor and his library card.' },
      { title: 'गोदान', authors: ['मुंशी प्रेमचंद'], category: 'Fiction', publicationYear: 1936 },
      { title: '100% Cotton', authors: ['Zed Weaver'], category: 'Crafts', publicationYear: 2011 },
    ]);
  }, 60_000);
  afterAll(() => fx?.teardown(), 60_000);

  describe('search', () => {
    it('puts the very title first, then titles, then where else the words are', async () => {
      expect(await titles({ search: 'library' })).toEqual(['Library', 'The Midnight Library', 'Stories from the Sea']);
      expect(await titles({ search: 'library', sort: 'title' })).toEqual(['Library', 'Stories from the Sea', 'The Midnight Library']);
    });

    it.each([
      ['midn', 'The Midnight Library'], // the start of a word
      ['haig midnight', 'The Midnight Library'], // any order, title and author
      ['the midnight', 'The Midnight Library'],
      ['978-0-525-55947-4', 'The Midnight Library'],
      ['97805255', 'The Midnight Library'],
      ['story', 'Stories from the Sea'], // another form of the word
      ['garcia marquez', 'Stories from the Sea'],
      ['GARCÍA', 'Stories from the Sea'],
      ['गोदान', 'गोदान'],
      ['प्रेमचंद', 'गोदान'],
      ['crafts', '100% Cotton'],
      ['100%', '100% Cotton'],
    ])('finds %s', async (typed, title) => {
      expect((await titles({ search: typed }))[0]).toBe(title);
    });

    it.each(["'); DROP TABLE books; --", ':* & | !', "'", '\\', '%%%', '()', '“”'])('takes %s as plain text', async (typed) => {
      expect(await titles({ search: typed })).toEqual([]);
    });

    it('needs every word, and little words only count alone', async () => {
      expect(await titles({ search: 'midnight sailor' })).toEqual([]);
      expect(await titles({ search: 'midnight for the' })).toEqual(['The Midnight Library']);
      expect(await titles({ search: 'the' })).toContain('The Midnight Library');
    });

    it('suggests what a typo was meant to be, and only then', async () => {
      expect((await search({ search: 'midnigt libary' })).didYouMean).toBe('The Midnight Library');
      expect((await search({ search: 'marqez' })).didYouMean).toBe('Gabriel García Márquez');
      expect((await search({ search: 'qqqwwwzzz' })).didYouMean).toBeUndefined();
      expect((await search({ search: 'midnight' })).didYouMean).toBeUndefined();
    });

    it('follows changes to a book, its authors and its categories', async () => {
      await db.query(`UPDATE "books" SET "title" = 'The Lighthouse' WHERE "title" = 'Library'`);
      expect(await titles({ search: 'lighthouse' })).toEqual(['The Lighthouse']);
      await db.query(`UPDATE "authors" SET "name" = 'Ann Keeper' WHERE "name" = 'Ann Other'`);
      expect(await titles({ search: 'keeper' })).toEqual(['The Lighthouse']);
      expect(await titles({ search: 'other' })).toEqual([]);
      await db.query(`UPDATE "categories" SET "name" = 'Handicraft' WHERE "name" = 'Crafts'`);
      expect(await titles({ search: 'handicraft' })).toEqual(['100% Cotton']);
      const [{ id }] = await db.query(`INSERT INTO "books" ("title") VALUES ('Shortlived') RETURNING "book_id" AS "id"`);
      expect(await titles({ search: 'shortlived' })).toEqual(['Shortlived']);
      await db.query(`DELETE FROM "books" WHERE "book_id" = $1`, [id]);
      expect(await titles({ search: 'shortlived' })).toEqual([]);
    });
  });

  describe('filters', () => {
    beforeAll(async () => {
      await db.query(`UPDATE "book_editions" SET "language" = 'Hindi', "format" = 'Hardcover' WHERE "book_id" = $1`, [await idOf('गोदान')]);
      // An English hardcover from 1970 beside the paperback from 1955
      await db.query(
        `INSERT INTO "book_editions" ("book_id", "publisher_id", "format", "language", "publication_date")
         SELECT "book_id", "publisher_id", 'Hardcover', 'English', '1970-06-01' FROM "book_editions" WHERE "book_id" = $1`,
        [await idOf('Stories from the Sea')],
      );
      await db.query(
        `UPDATE "book_copies" c SET "status" = 'LOST' FROM "book_editions" e WHERE e."edition_id" = c."edition_id" AND e."book_id" = $1`,
        [await idOf('The Lighthouse')],
      );
    });

    it('go by language, format, year and genre, about one and the same edition', async () => {
      expect(await titles({ language: 'Hindi' })).toEqual(['गोदान']);
      expect(await titles({ yearFrom: 1936, yearTo: 1955, sort: 'title' })).toEqual(['Stories from the Sea', 'गोदान']);
      expect(await titles({ format: 'Hardcover', language: 'English' })).toEqual(['Stories from the Sea']);
      expect(await titles({ format: 'Hardcover', yearTo: 1960 })).toEqual(['गोदान']); // the 1955 one is a paperback
      expect(await titles({ category: 'fiction', yearFrom: 2000 })).toEqual(['The Midnight Library']);
      await send(fx.owner, 'get', '/catalog?yearFrom=abc').expect(400);
    });

    it('count only books that are available, on every page', async () => {
      const all = await search({ status: 'available', limit: 2, sort: 'title' });
      expect(all.total).toBe(4);
      const next = await search({ status: 'available', limit: 2, offset: 2, sort: 'title' });
      expect([...all.items, ...next.items]).toHaveLength(4);
      expect([...all.items, ...next.items].map((b) => b.title)).not.toContain('The Lighthouse');
      expect(await titles({ status: 'available', format: 'Hardcover' })).toEqual(['गोदान']); // no copy of the 1970 one
    });

    it('offer what the catalog has', async () => {
      const facets = (await send(fx.readerA, 'get', '/catalog/facets').expect(200)).body;
      expect(facets.genres[0]).toBe('Fiction');
      expect(facets.languages.sort()).toEqual(['English', 'Hindi']);
      expect(facets.years).toEqual({ from: 1936, to: 2020 });
    });

    it('show the year of the first edition', async () => {
      expect((await search({ search: 'sailor' })).items[0].publicationYear).toBe(1955);
      expect((await send(fx.readerA, 'get', `/catalog/${await idOf('Stories from the Sea')}`).expect(200)).body.publicationYear).toBe(1955);
    });
  });

  it('suggests titles, authors and genres by the start of a word', async () => {
    const suggest = async (q: string) =>
      (await fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/catalog/suggestions')).query({ q }).set(fx.auth(fx.readerA)).expect(200)).body;
    expect(await suggest('mid')).toEqual([{ kind: 'BOOK', bookId: await idOf('The Midnight Library'), text: 'The Midnight Library', detail: 'Matt Haig' }]);
    expect(await suggest('marq')).toEqual([{ kind: 'AUTHOR', text: 'Gabriel García Márquez' }]);
    expect(await suggest('fic')).toEqual([{ kind: 'GENRE', text: 'Fiction' }]);
    expect(await suggest('ight')).toEqual([]); // not the start of a word
    expect(await suggest('m')).toEqual([]);
    expect(await suggest('%%')).toEqual([]);
    await fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/catalog/suggestions')).query({ q: 'mid' }).set(fx.auth(fx.otherOwner)).expect(403);
  });

  it('prefers the entry this library has when a book was catalogued twice', async () => {
    await addBooks([{ title: 'Twice Told', authors: ['Same Person'] }], fx.lib2);
    await addBooks([{ title: 'Twice Told', authors: ['Same Person'] }]);
    const [first] = (await search({ search: 'twice told' })).items;
    expect(first.totalCopies).toBe(1);
    const there = await search({ search: 'twice told' }, fx.lib2);
    expect(there.items[0]).toMatchObject({ totalCopies: 1 });
    expect(there.items[0].bookId).not.toBe(first.bookId);
    const suggested = (await send(fx.readerA, 'get', '/catalog/suggestions?q=twice').expect(200)).body;
    expect(suggested).toEqual([expect.objectContaining({ bookId: first.bookId })]);
  });

  it('alerts readers to new books the same way the search finds them', async () => {
    await send(fx.readerB, 'post', '/saved-searches', { keywords: 'volcano' }).expect(201);
    await db.query(`UPDATE "saved_searches" SET "checked_until" = NOW() - INTERVAL '2 days'`);
    await addBooks([{ title: 'Volcanoes of Iceland' }, { title: 'Glaciers of Iceland' }]);
    await db.query(`UPDATE "book_copies" SET "created_at" = NOW() - INTERVAL '1 day' WHERE "created_at" > NOW() - INTERVAL '1 minute'`);
    const noon = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00+05:30`);
    noon.setDate(noon.getDate() + 1);
    await fx.app.get(SavedSearchesService).sendNewBookAlerts(fx.orgId, fx.lib1, { now: noon });
    const sent = await db.query(`SELECT "body" FROM "notifications" WHERE "user_id" = $1 AND "event_type" = 'SAVED_SEARCH_MATCH'`, [fx.readerB.userId]);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toContain('Volcanoes');
    expect(sent[0].body).not.toContain('Glaciers');
  });

  describe('copies at other branches', () => {
    let book: string;
    let edition: string;
    const branches = async (user: TestUser) => (await send(user, 'get', `/catalog/${book}/branches`).expect(200)).body;
    const sendHere = (user: TestUser) => send(user, 'post', `/catalog/${book}/branches/${fx.lib2}/send-here`, { editionId: edition });

    beforeAll(async () => {
      await addBooks([{ title: 'Only Over There', copies: 1 }], fx.lib2);
      book = await idOf('Only Over There');
      [{ id: edition }] = await db.query(`SELECT "edition_id" AS "id" FROM "book_editions" WHERE "book_id" = $1`, [book]);
    });

    it('are shown to readers, saying where they are a member', async () => {
      expect(await branches(fx.readerA)).toEqual([
        { libraryId: fx.lib2, libraryName: 'Branch Two', member: false, editions: [{ editionId: edition, editionLabel: expect.any(String), available: 1 }] },
      ]);
      await db.query(`INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status") VALUES ($1, $2, 'READER', 'ACTIVE')`, [
        fx.lib2,
        fx.readerB.userId,
      ]);
      expect((await branches(fx.readerB))[0].member).toBe(true);
      // Reached with a hold at that branch itself; others are still refused there
      const hold = (id: string) => send(id === 'a' ? fx.readerA : fx.readerB, 'post', '/circulation/reservations', { editionId: edition }, fx.lib2);
      await hold('a').expect(403);
      const placed = (await hold('b').expect(201)).body;
      expect(await branches(fx.readerA)).toEqual([]); // set aside for that reader now
      await send(fx.readerB, 'post', `/circulation/reservations/${placed.reservationId}/cancel`, undefined, fx.lib2).expect((r) => expect(r.status).toBeLessThan(300));
    });

    it('can be asked for by a reader, once, and the request goes with the hold', async () => {
      const { hold, asked } = (await sendHere(fx.readerA).expect(201)).body;
      expect(asked).toBe(true);
      expect(hold).toMatchObject({ status: 'WAITLISTED', readerUserId: fx.readerA.userId, libraryId: fx.lib1 });
      const requests = () => db.query(`SELECT "status", "from_library_id" AS "from" FROM "copy_transfers" WHERE "reservation_id" = $1`, [hold.reservationId]);
      expect(await requests()).toEqual([{ status: 'REQUESTED', from: fx.lib2 }]);
      await sendHere(fx.readerB).expect(409); // the only copy is promised
      await send(fx.readerA, 'post', `/circulation/reservations/${hold.reservationId}/cancel`).expect((r) => expect(r.status).toBeLessThan(300));
      expect(await requests()).toEqual([{ status: 'CANCELLED', from: fx.lib2 }]);
      expect(await branches(fx.readerA)).toHaveLength(1);
    });

    it('are not asked for when there is a copy here', async () => {
      await addBooks([{ title: 'Here Too', isbn: '9780306406157' }]);
      await addBooks([{ title: 'Here Too', isbn: '9780306406157' }], fx.lib2);
      const id = await idOf('Here Too');
      const [{ e }] = await db.query(`SELECT "edition_id" AS "e" FROM "book_editions" WHERE "book_id" = $1`, [id]);
      const res = await send(fx.readerA, 'post', `/catalog/${id}/branches/${fx.lib2}/send-here`, { editionId: e }).expect(201);
      expect(res.body).toMatchObject({ asked: false, hold: { status: 'ALLOCATED' } });
      await send(fx.readerA, 'post', `/catalog/${id}/branches/${fx.lib1}/send-here`, { editionId: e }).expect(409); // itself
    });
  });
});
