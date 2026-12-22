/** Events with sign-ups and waitlists, and reading challenges with badges, over HTTP. */
import { DataSource } from 'typeorm';
import { CreateEventRequest, LibraryEventDto, SaveChallengeRequest } from '@library/contracts';
import { EventsService } from '../src/modules/events/events.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

const DAY = 24 * 60 * 60 * 1000;
const localDate = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date(Date.now() + days * DAY));

describe('Events and reading challenges over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let readerC: TestUser;

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const messages = async (user: TestUser, eventType: string) =>
    (await db.query(`SELECT "title", "body" FROM "notifications" WHERE "user_id" = $1 AND "event_type" = $2 ORDER BY "created_at"`, [
      user.userId,
      eventType,
    ])) as { title: string; body: string }[];

  beforeAll(async () => {
    fx = await createHttpFixture('events');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    readerC = await fx.register('readerc');
    await db.query(`INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status") VALUES ($1, $2, 'READER', 'ACTIVE')`, [
      fx.lib1,
      readerC.userId,
    ]);
    await fx.app.get(DataSource).query(
      `INSERT INTO "org_memberships" ("organization_id", "user_id", "role", "status") VALUES ($1, $2, 'MEMBER', 'ACTIVE')`,
      [fx.orgId, readerC.userId],
    );
    await db.query(`INSERT INTO "reader_profiles" ("user_id", "display_name") VALUES ($1, 'Reader C')`, [readerC.userId]);
    await fx.seedDemo(fx.lib1);
  }, 60_000);
  afterAll(() => fx?.teardown(), 60_000);

  describe('events', () => {
    const talk: CreateEventRequest = {
      kind: 'AUTHOR_TALK', title: 'An evening talk', description: '', place: 'Main hall', date: localDate(3), startTime: '17:00', endTime: '18:30',
      capacity: 1, audience: null, bookId: null, repeat: null,
    };
    const listed = async (user: TestUser, title: string): Promise<LibraryEventDto[]> =>
      (await send(user, 'get', '/events').expect(200)).body.events.filter((e: LibraryEventDto) => e.title === title);
    const add = async (change: Partial<CreateEventRequest>) => {
      await send(fx.librarian, 'post', '/events', { ...talk, ...change }).expect(201);
      return listed(fx.librarian, change.title!);
    };
    const join = (user: TestUser, eventId: string, laterToo = false) =>
      send(user, 'post', `/events/${eventId}/signups`, { userId: user.userId, laterToo });
    const leave = (user: TestUser, eventId: string, laterToo = false) =>
      send(user, 'delete', `/events/${eventId}/signups/${user.userId}?laterToo=${laterToo}`);

    it('keeps the library’s own clock and refuses what makes no sense', async () => {
      const [event] = await add({ title: 'Clock' });
      expect(event.startsAt).toBe(new Date(`${localDate(3)}T17:00:00+05:30`).toISOString());
      expect(event).toMatchObject({ going: 0, waiting: 0, mine: [], seriesId: null, cancelled: false });
      for (const wrong of [{ date: localDate(-1) }, { endTime: '16:00' }, { capacity: 0 }, { place: ' ' }, { repeat: 'WEEKLY' as const }]) {
        await send(fx.librarian, 'post', '/events', { ...talk, ...wrong }).expect(400);
      }
      await send(fx.readerA, 'post', '/events', talk).expect(403);
    });

    it('gives a free place to whoever has waited longest', async () => {
      const [{ eventId }] = await add({ title: 'Small room' });
      expect((await join(fx.readerA, eventId).expect(200)).body).toEqual({ going: 1, waiting: 0 });
      expect((await join(readerC, eventId).expect(200)).body).toEqual({ going: 0, waiting: 1 });
      await join(fx.readerB, eventId).expect(200);
      await join(fx.readerB, eventId).expect(409);
      expect((await listed(fx.readerB, 'Small room'))[0].mine).toMatchObject([{ status: 'WAITLISTED', waitingPosition: 2 }]);

      await leave(fx.readerA, eventId).expect(204);
      expect((await listed(readerC, 'Small room'))[0]).toMatchObject({ going: 1, waiting: 1, mine: [{ status: 'GOING', waitingPosition: null }] });
      expect((await listed(fx.readerB, 'Small room'))[0].mine).toMatchObject([{ waitingPosition: 1 }]);
      expect(await messages(readerC, 'EVENT_PLACE_FREE')).toHaveLength(1);
      expect(await messages(fx.readerB, 'EVENT_PLACE_FREE')).toHaveLength(0);
    });

    it('never gives the last place away twice', async () => {
      const [{ eventId }] = await add({ title: 'Rush' });
      const results = await Promise.all([fx.readerA, fx.readerB, readerC].map((r) => join(r, eventId)));
      expect(results.map((r) => r.body.going).sort()).toEqual([0, 0, 1]);
      expect((await listed(fx.readerA, 'Rush'))[0]).toMatchObject({ going: 1, waiting: 2 });
    });

    it('nobody can sign up or withdraw somebody else', async () => {
      const [{ eventId }] = await add({ title: 'Mine only', capacity: null });
      await send(fx.readerA, 'post', `/events/${eventId}/signups`, { userId: fx.readerB.userId, laterToo: false }).expect(404);
      await join(fx.readerB, eventId).expect(200);
      await send(fx.readerA, 'delete', `/events/${eventId}/signups/${fx.readerB.userId}`).expect(404);
      await send(fx.owner, 'get', `/events/${eventId}/attendees`, undefined, fx.lib2).expect(404);
    });

    it('repeats, with a sign-up for one session or all that follow', async () => {
      const [book] = await db.query(`SELECT "book_id" AS "id", "title" FROM "books" LIMIT 1`);
      const club = await add({ title: 'Book club', kind: 'BOOK_CLUB', repeat: 'WEEKLY', sessions: 4, capacity: null, bookId: book.id });
      expect(club).toHaveLength(4);
      expect(new Set(club.map((e) => e.seriesId)).size).toBe(1);
      expect(club[0].book).toEqual({ bookId: book.id, title: book.title });
      expect(new Date(club[3].startsAt).getTime() - new Date(club[0].startsAt).getTime()).toBe(21 * DAY);

      expect((await join(fx.readerA, club[1].eventId, true).expect(200)).body).toEqual({ going: 3, waiting: 0 });
      await leave(fx.readerA, club[3].eventId).expect(204);
      const going = (await listed(fx.readerA, 'Book club')).map((e) => e.mine.length);
      expect(going).toEqual([0, 1, 1, 0]);

      // A new place for the second session and all later ones: one message, and every session keeps its day.
      await send(fx.librarian, 'put', `/events/${club[1].eventId}`, {
        ...talk, kind: 'BOOK_CLUB', title: 'Book club', capacity: null, bookId: null, date: localDate(10), place: 'Garden room', laterToo: true,
      }).expect(204);
      const moved = await listed(fx.readerA, 'Book club');
      expect(moved.map((e) => e.place)).toEqual(['Main hall', 'Garden room', 'Garden room', 'Garden room']);
      expect(moved.map((e) => e.startsAt)).toEqual(club.map((e) => e.startsAt));
      expect(await messages(fx.readerA, 'EVENT_CHANGED')).toHaveLength(1);

      await send(fx.librarian, 'post', `/events/${club[2].eventId}/cancel`, { laterToo: true }).expect(204);
      expect((await listed(fx.readerA, 'Book club')).map((e) => e.cancelled)).toEqual([false, false, true]); // the fourth wasn't theirs
      expect((await listed(fx.librarian, 'Book club')).map((e) => e.cancelled)).toEqual([false, false, true, true]);
      expect(await messages(fx.readerA, 'EVENT_CANCELLED')).toHaveLength(1);
      await join(fx.readerB, club[2].eventId).expect(409);
    });

    it('lets more people in when there is more room', async () => {
      const [{ eventId }] = await add({ title: 'Bigger room' });
      await join(fx.readerA, eventId).expect(200);
      await join(fx.readerB, eventId).expect(200);
      await send(fx.librarian, 'put', `/events/${eventId}`, { ...talk, title: 'Bigger room', capacity: 5, laterToo: false }).expect(204);
      expect((await listed(fx.readerB, 'Bigger room'))[0]).toMatchObject({ going: 2, waiting: 0 });
    });

    it('checks people in at the door on the day, by list or card', async () => {
      const [{ eventId }] = await add({ title: 'At the door' });
      await join(fx.readerA, eventId).expect(200);
      const checkIn = (body: object) => send(fx.librarian, 'post', `/events/${eventId}/check-ins`, body);
      await checkIn({ userId: fx.readerA.userId }).expect(400);
      await db.query(`UPDATE "events" SET "starts_at" = NOW() - INTERVAL '1 minute', "ends_at" = NOW() + INTERVAL '1 hour' WHERE "event_id" = $1`, [eventId]);
      expect((await checkIn({ userId: fx.readerA.userId }).expect(200)).body.walkIn).toBe(false);
      await checkIn({ userId: fx.readerA.userId }).expect(409);
      const [{ card }] = await db.query(`SELECT "card_number" AS "card" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [
        fx.lib1,
        fx.readerB.userId,
      ]);
      expect((await checkIn({ cardNumber: card.toLowerCase() }).expect(200)).body.walkIn).toBe(true);
      await checkIn({ cardNumber: '00000-00000' }).expect(404);
      await checkIn({}).expect(400);
      await send(fx.librarian, 'delete', `/events/${eventId}/check-ins/${fx.readerA.userId}`).expect(204);
      const people = (await send(fx.librarian, 'get', `/events/${eventId}/attendees`).expect(200)).body;
      expect(people.map((p: any) => [p.userId === fx.readerB.userId, !!p.attendedAt]).sort()).toEqual([[false, false], [true, true]]);
      await leave(fx.readerA, eventId).expect(409); // it has started
    });

    it('reminds those going once, the day before, and not at night', async () => {
      const [{ eventId }] = await add({ title: 'Reminded', date: localDate(5), startTime: '17:00' });
      await join(fx.readerA, eventId).expect(200);
      await join(fx.readerB, eventId).expect(200);
      const run = (at: string) => fx.app.get(EventsService).sendReminders(fx.orgId, fx.lib1, new Date(at));
      const mine = async (user: TestUser) => (await messages(user, 'EVENT_REMINDER')).filter((m) => m.title.includes('Reminded'));
      await run(`${localDate(4)}T12:00:00+05:30`);
      expect(await mine(fx.readerA)).toHaveLength(0);
      expect((await run(`${localDate(4)}T22:30:00+05:30`)).quietHours).toBe(true);
      await run(`${localDate(5)}T09:30:00+05:30`);
      await run(`${localDate(5)}T10:30:00+05:30`);
      expect(await mine(fx.readerA)).toHaveLength(1);
      expect(await mine(fx.readerB)).toHaveLength(0); // still waiting
    });
  });

  describe('reading challenges', () => {
    const challenge: SaveChallengeRequest = {
      title: 'Two books', description: '', targetBooks: 2, startsOn: localDate(-2), endsOn: localDate(30), categoryId: null, audience: null, leaderboard: true,
    };
    let copies: { barcode: string; bookId: string }[];
    const create = async (change: Partial<SaveChallengeRequest>) =>
      (await send(fx.librarian, 'post', '/challenges', { ...challenge, ...change }).expect(201)).body.challengeId as string;
    const get = async (user: TestUser, id: string) => {
      const { challenges } = (await send(user, 'get', '/challenges').expect(200)).body;
      return challenges.find((c: any) => c.challengeId === id);
    };
    const borrow = async (user: TestUser, barcode: string) =>
      (await send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: user.userId }).expect(201)).body.loanId as string;
    const giveBack = (barcode: string) => send(fx.librarian, 'post', '/circulation/return', { barcode }).expect((r) => expect([200, 201]).toContain(r.status));
    const badges = async (user: TestUser, title: string) =>
      (await fx.api().get(`/api/v1/organizations/${fx.orgId}/community/badges/my`).set(fx.auth(user)).expect(200)).body.filter((b: any) => b.name === title);

    beforeAll(async () => {
      copies = await db.query(
        `SELECT DISTINCT ON (e."book_id") c."barcode", e."book_id" AS "bookId" FROM "book_copies" c JOIN "book_editions" e USING ("edition_id")
         WHERE c."library_id" = $1 AND c."status" = 'AVAILABLE' ORDER BY e."book_id"`,
        [fx.lib1],
      );
    });

    it('counts returned books by themselves, gives the badge once, and takes it back with an undone return', async () => {
      const id = await create({ title: 'Two books' });
      await borrow(fx.readerA, copies[0].barcode);
      await giveBack(copies[0].barcode);
      await borrow(fx.readerA, copies[0].barcode); // the same title again counts once
      await giveBack(copies[0].barcode);
      expect((await get(fx.readerA, id)).progress).toEqual([expect.objectContaining({ userId: fx.readerA.userId, books: 1, completedAt: null })]);

      const loanId = await borrow(fx.readerA, copies[1].barcode);
      await giveBack(copies[1].barcode);
      expect(await get(fx.readerA, id)).toMatchObject({ finishers: 1, progress: [{ books: 2, completedAt: expect.any(String) }] });
      expect(await badges(fx.readerA, 'Two books')).toHaveLength(1);
      expect(await messages(fx.readerA, 'CHALLENGE_COMPLETED')).toHaveLength(1);

      await send(fx.librarian, 'post', `/circulation/loans/${loanId}/undo-return`).expect((r) => expect([200, 201]).toContain(r.status));
      expect(await get(fx.readerA, id)).toMatchObject({ finishers: 0, progress: [{ books: 1, completedAt: null }] });
      expect(await badges(fx.readerA, 'Two books')).toHaveLength(0);

      await giveBack(copies[1].barcode);
      expect(await badges(fx.readerA, 'Two books')).toHaveLength(1);
      expect(await messages(fx.readerA, 'CHALLENGE_COMPLETED')).toHaveLength(1);
    });

    it('can be for one category or audience', async () => {
      const [category] = await db.query(`INSERT INTO "categories" ("name") VALUES ('Picture Books') RETURNING "category_id" AS "id"`);
      await db.query(`INSERT INTO "book_categories" ("book_id", "category_id") VALUES ($1, $2)`, [copies[0].bookId, category.id]);
      const byCategory = await create({ title: 'Pictures', categoryId: category.id });
      const forChildren = await create({ title: 'Children', audience: 'CHILDREN' });
      const forTeens = await create({ title: 'Teens', audience: 'TEEN', targetBooks: 1 });
      const books = async (id: string) => (await get(fx.readerA, id)).progress[0].books;
      expect([await books(byCategory), await books(forChildren), await books(forTeens)]).toEqual([1, 1, 0]);

      const setAudience = (audience: string | null) => send(fx.librarian, 'put', `/catalog/${copies[1].bookId}/audience`, { audience });
      expect((await setAudience('TEEN').expect(200)).body).toMatchObject({ audience: 'TEEN', forChildren: false });
      expect(await books(forTeens)).toBe(1);
      await setAudience('BABY').expect(400);
      expect((await setAudience(null).expect(200)).body.audience).toBeNull();
    });

    it('shows on the leaderboard only those who chose it', async () => {
      const id = await create({ title: 'Leaders' });
      expect((await get(fx.readerB, id)).leaders).toEqual([]);
      const show = (showName: boolean) => send(fx.readerA, 'put', `/challenges/${id}/my-name`, { showName });
      await show(true).expect(204);
      expect((await get(fx.readerB, id)).leaders).toEqual([{ name: expect.stringContaining('readera'), books: 2 }]);
      await show(false).expect(204);
      expect((await get(fx.readerB, id)).leaders).toEqual([]);
      const quiet = await create({ title: 'No leaders', leaderboard: false });
      expect((await get(fx.readerB, quiet)).leaders).toBeNull();
      await send(fx.readerA, 'put', `/challenges/${quiet}/my-name`, { showName: true }).expect(400);
    });

    it('leaves out books of readers who keep no history', async () => {
      const id = await create({ title: 'Forgotten' });
      await borrow(fx.readerB, copies[2].barcode);
      await giveBack(copies[2].barcode);
      expect((await get(fx.readerB, id)).progress[0].books).toBe(1);
      await send(fx.readerB, 'delete', '/reading/history').expect((r) => expect(r.status).toBeLessThan(300));
      expect((await get(fx.readerB, id)).progress[0].books).toBe(0);
    });

    it('finishes at once for those who already have enough, and leaves earned badges when removed', async () => {
      const id = await create({ title: 'Hard', targetBooks: 50 });
      expect(await badges(fx.readerA, 'Hard')).toHaveLength(0);
      await send(fx.librarian, 'put', `/challenges/${id}`, { ...challenge, title: 'Easier', targetBooks: 2 }).expect(204);
      expect(await badges(fx.readerA, 'Easier')).toHaveLength(1);
      await send(fx.librarian, 'delete', `/challenges/${id}`).expect(204);
      expect(await get(fx.readerA, id)).toBeUndefined();
      expect(await badges(fx.readerA, 'Easier')).toHaveLength(1);
      await send(fx.librarian, 'post', '/challenges', { ...challenge, endsOn: localDate(-3) }).expect(400);
      await send(fx.readerA, 'delete', `/challenges/${id}`).expect(403);
    });
  });
});
