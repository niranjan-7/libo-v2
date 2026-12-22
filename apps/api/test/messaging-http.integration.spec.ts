/** Saved searches with new-book alerts, reports emailed on a schedule, and emailed notifications. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { EmailMessage, EmailServerUnavailableError, EmailService } from '../src/modules/email/email.service';
import { EmailNotificationSender } from '../src/modules/notifications/email-notification-sender';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { SavedSearchesService } from '../src/modules/reading/saved-searches.service';
import { ReportSchedulesService } from '../src/modules/reports/report-schedules.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

const DAY = 24 * 60 * 60 * 1000;
/** Noon on a day this far from today, both in India, where the test library is. */
const IST = 5.5 * 60 * 60 * 1000;
const noon = (days: number) => new Date(`${new Date(Date.now() + IST + days * DAY).toISOString().slice(0, 10)}T06:30:00Z`);

describe('Messaging over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let sent: EmailMessage[];
  let serverDown: boolean;

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    fx = await createHttpFixture('messaging');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
  }, 60_000);
  afterAll(() => fx?.teardown());

  beforeEach(() => {
    sent = [];
    serverDown = false;
    const email = fx.app.get(EmailService, { strict: false });
    jest.spyOn(email, 'configured', 'get').mockReturnValue(true);
    jest.spyOn(email, 'send').mockImplementation(async (m) => {
      if (serverDown) throw new EmailServerUnavailableError('connect ECONNREFUSED');
      sent.push(m);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  describe('saved searches', () => {
    let barcode = 0;
    let shelf: string;
    beforeAll(async () => {
      const [floor] = await db.query(
        `INSERT INTO "library_floors" ("library_id", "name", "floor_number") VALUES ($1, 'Test floor', 99) RETURNING "floor_id"`,
        [fx.lib1],
      );
      const [location] = await db.query(
        `INSERT INTO "locations" ("library_id", "floor_id", "location_type", "code", "name")
         VALUES ($1, $2, 'SHELF', 'MSG-S1', 'Test shelf') RETURNING "location_id"`,
        [fx.lib1, floor.floor_id],
      );
      shelf = location.location_id;
    });
    const addBook = async (title: string, author: string, genre: string, at: Date) => {
      const named = async (table: string, id: string, name: string) => {
        const [found] = await db.query(`SELECT "${id}" AS id FROM "${table}" WHERE "name" = $1`, [name]);
        if (found) return found.id;
        return (await db.query(`INSERT INTO "${table}" ("name") VALUES ($1) RETURNING "${id}" AS id`, [name]))[0].id;
      };
      const [book] = await db.query(`INSERT INTO "books" ("title") VALUES ($1) RETURNING "book_id"`, [title]);
      const [edition] = await db.query(
        `INSERT INTO "book_editions" ("book_id", "publisher_id", "isbn", "format") VALUES ($1, $2, $3, 'Paperback') RETURNING "edition_id"`,
        [book.book_id, await named('publishers', 'publisher_id', 'Test Press'), `978000000${1000 + barcode}`],
      );
      await db.query(`INSERT INTO "book_authors" ("book_id", "author_id") VALUES ($1, $2)`, [book.book_id, await named('authors', 'author_id', author)]);
      await db.query(`INSERT INTO "book_categories" ("book_id", "category_id") VALUES ($1, $2)`, [book.book_id, await named('categories', 'category_id', genre)]);
      await db.query(
        `INSERT INTO "book_copies" ("edition_id", "library_id", "barcode", "status", "condition", "created_at", "home_location_id")
         VALUES ($1, $2, $3, 'AVAILABLE', 'NEW', $4, $5)`,
        [edition.edition_id, fx.lib1, `MSG-${barcode++}`, at, shelf],
      );
      return book.book_id as string;
    };
    const alerts = async (user: TestUser) =>
      db.query(
        `SELECT "title", "body", "payload" FROM "notifications"
         WHERE "user_id" = $1 AND "event_type" = 'SAVED_SEARCH_MATCH' ORDER BY "created_at"`,
        [user.userId],
      );
    const sweep = (now: Date) => fx.app.get(SavedSearchesService).sendNewBookAlerts(fx.orgId, fx.lib1, { now });

    it('are private, need something to look for, and stop at ten', async () => {
      await send(fx.readerB, 'post', '/saved-searches', { keywords: '  ' }).expect(400);
      const { body: first } = await send(fx.readerB, 'post', '/saved-searches', { keywords: 'moon' }).expect(201);
      await send(fx.readerB, 'post', '/saved-searches', { keywords: ' MOON ' }).expect(409);
      for (let i = 1; i < 10; i++) await send(fx.readerB, 'post', '/saved-searches', { author: `Author ${i}` }).expect(201);
      await send(fx.readerB, 'post', '/saved-searches', { genre: 'Poetry' }).expect(400);

      expect((await send(fx.readerB, 'get', '/saved-searches').expect(200)).body.items).toHaveLength(10);
      expect((await send(fx.readerA, 'get', '/saved-searches').expect(200)).body.items).toEqual([]);
      await send(fx.readerA, 'put', `/saved-searches/${first.searchId}`, { alertsOn: false }).expect(404);
      await send(fx.readerA, 'delete', `/saved-searches/${first.searchId}`).expect(204);
      await send(fx.otherOwner, 'get', '/saved-searches').expect(403);
      expect((await send(fx.readerB, 'get', '/saved-searches')).body.items).toHaveLength(10);
      await db.query(`DELETE FROM "saved_searches" WHERE "user_id" = $1`, [fx.readerB.userId]);
    });

    it('tell a reader once a day about new books that match all of a search', async () => {
      await send(fx.readerA, 'post', '/saved-searches', { author: 'le guin', genre: 'science fiction' }).expect(201);
      const { body: byWord } = await send(fx.readerA, 'post', '/saved-searches', { keywords: '100%' }).expect(201);
      const morning = noon(1);
      const earlier = new Date(morning.getTime() - 60 * 60 * 1000);
      const old = await addBook('Already Here', 'Ursula K. Le Guin', 'Science Fiction', new Date(Date.now() - 30 * DAY));
      const match = await addBook('The Dispossessed', 'Ursula K. Le Guin', 'Science Fiction', earlier);
      await addBook('No Time to Spare', 'Ursula K. Le Guin', 'Essays', earlier);
      await addBook('10 Things', 'Someone Else', 'Essays', earlier); // % is not a wildcard

      expect((await sweep(new Date(morning.getTime() - 10 * 60 * 60 * 1000))).quietHours).toBe(true);
      expect(await sweep(morning)).toEqual({ alertsSent: 1, quietHours: false });
      expect(await alerts(fx.readerA)).toEqual([
        { title: 'New in the library: The Dispossessed', body: '"The Dispossessed" matches a search you saved.', payload: { bookId: match } },
      ]);
      // A second copy of an old book isn't a new book, and the day's alert has gone out.
      await db.query(
        `INSERT INTO "book_copies" ("edition_id", "library_id", "barcode", "status", "condition", "created_at", "home_location_id")
         SELECT "edition_id", $2, 'MSG-AGAIN', 'AVAILABLE', 'NEW', $3, $4 FROM "book_editions" WHERE "book_id" = $1`,
        [old, fx.lib1, morning, shelf],
      );
      await addBook('100% Later', 'Someone Else', 'Essays', morning);
      expect((await sweep(new Date(morning.getTime() + 60 * 60 * 1000))).alertsSent).toBe(0);

      // The next day: one message for both searches.
      await addBook('The Lathe of Heaven', 'Ursula K. Le Guin', 'Science Fiction', new Date(morning.getTime() + 60_000));
      expect((await sweep(noon(2))).alertsSent).toBe(1);
      expect((await alerts(fx.readerA))[1]).toEqual({
        title: '2 new books match your saved searches',
        body: '"The Lathe of Heaven", "100% Later".',
        payload: {},
      });

      // Off, then on again: nothing from in between.
      await db.query(`UPDATE "book_copies" SET "created_at" = NOW() - INTERVAL '30 days'`);
      await send(fx.readerA, 'put', `/saved-searches/${byWord.searchId}`, { alertsOn: false }).expect(200);
      await addBook('100% While Off', 'Someone Else', 'Essays', new Date(Date.now() - 60_000));
      const { body } = await send(fx.readerA, 'put', `/saved-searches/${byWord.searchId}`, { alertsOn: true }).expect(200);
      expect(body.alertsOn).toBe(true);
      expect((await sweep(noon(3))).alertsSent).toBe(0);
    });

    it('finds books by author in the catalog, with their other details intact', async () => {
      const { body } = await send(fx.readerA, 'get', '/catalog?author=GUIN&category=Essays').expect(200);
      expect(body.items.map((b: any) => b.title)).toEqual(['No Time to Spare']);
    });
  });

  describe('scheduled reports', () => {
    const run = (now: Date) => fx.app.get(ReportSchedulesService).sendDue(fx.orgId, fx.lib1, { now });
    const only = async () => (await send(fx.owner, 'get', '/report-schedules').expect(200)).body.items[0];

    it('are for staff, and go only to staff', async () => {
      const body = { kind: 'loans', frequency: 'DAILY', recipientUserIds: [fx.librarian.userId] };
      await send(fx.readerA, 'get', '/report-schedules').expect(403);
      await send(fx.readerA, 'post', '/report-schedules', body).expect(403);
      await send(fx.librarian, 'post', '/report-schedules', { ...body, recipientUserIds: [] }).expect(400);
      await send(fx.librarian, 'post', '/report-schedules', { ...body, recipientUserIds: [fx.readerA.userId] }).expect(400);
      await send(fx.librarian, 'post', '/report-schedules', { ...body, recipientUserIds: [fx.otherOwner.userId] }).expect(400);
      await send(fx.librarian, 'post', '/report-schedules', { ...body, kind: 'secrets' }).expect(400);
      const { body: listed } = await send(fx.librarian, 'get', '/report-schedules').expect(200);
      expect(listed).toMatchObject({ items: [], emailConfigured: true });
      expect(listed.staff.map((s: any) => s.email).sort()).toEqual([fx.admin.email, fx.librarian.email, fx.owner.email].sort());
    });

    it('go out once on their day, retry when the mail server is down, and drop people who left', async () => {
      const { body: schedule } = await send(fx.owner, 'post', '/report-schedules', {
        kind: 'loans',
        frequency: 'DAILY',
        recipientUserIds: [fx.owner.userId, fx.librarian.userId],
      }).expect(201);
      expect(await run(noon(0))).toEqual({ sent: 0, failed: 0 });

      serverDown = true;
      expect(await run(noon(1))).toEqual({ sent: 0, failed: 1 });
      expect(await only()).toMatchObject({ lastSentAt: null, lastError: 'connect ECONNREFUSED' });
      serverDown = false;
      expect(await run(noon(1))).toEqual({ sent: 1, failed: 0 });
      expect(await run(noon(1))).toEqual({ sent: 0, failed: 0 });

      const covered = noon(0).toISOString().slice(0, 10);
      expect(sent).toHaveLength(1);
      expect(sent[0].to.sort()).toEqual([fx.librarian.email, fx.owner.email].sort());
      expect(sent[0].subject).toBe(`Loan history, Branch One, ${covered}`);
      expect(sent[0].attachments).toMatchObject([{ filename: `loans-${covered}.csv` }]);
      expect(sent[0].attachments![0].content).toContain('Title,Barcode,Borrower');
      expect(await only()).toMatchObject({ lastError: null, nextRunOn: noon(2).toISOString().slice(0, 10) });

      await db.query(`UPDATE "library_memberships" SET "status" = 'SUSPENDED' WHERE "user_id" = $1`, [fx.librarian.userId]);
      await send(fx.owner, 'post', `/report-schedules/${schedule.scheduleId}/send`).expect(200, { sentTo: 1 });
      expect(sent[1].to).toEqual([fx.owner.email]);
      await db.query(`UPDATE "library_memberships" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [fx.librarian.userId]);

      await send(fx.owner, 'put', `/report-schedules/${schedule.scheduleId}`, { active: false }).expect(200);
      expect(await run(noon(9))).toEqual({ sent: 0, failed: 0 });
      await send(fx.owner, 'delete', `/report-schedules/${schedule.scheduleId}`).expect(204);
      await send(fx.owner, 'post', `/report-schedules/${schedule.scheduleId}/send`).expect(404);
    });
  });

  it('emails notifications, and waits without losing any while the mail server is down', async () => {
    const service = new NotificationsService(
      fx.app.get(TenantConnectionService),
      new EmailNotificationSender(fx.app.get(EmailService, { strict: false }), fx.app.get(DataSource)),
    );
    await db.query(`DELETE FROM "notifications"`);
    const notify = (key: string) =>
      service.createNotification(fx.orgId, {
        userId: fx.readerA.userId, libraryId: fx.lib1, eventType: 'TEST', title: `News ${key}`, body: 'Hello', dedupeKey: key,
      });
    await notify('old');
    await db.query(`UPDATE "notifications" SET "created_at" = NOW() - INTERVAL '4 days'`);
    await notify('a');
    await notify('b');

    serverDown = true;
    for (let i = 0; i < 4; i++) await service.processDeliveries(fx.orgId);
    serverDown = false;
    expect(await service.processDeliveries(fx.orgId)).toMatchObject({ sentCount: 2, failedCount: 0 });
    expect(sent.map((m) => [m.to, m.subject])).toEqual([[[fx.readerA.email], 'News a'], [[fx.readerA.email], 'News b']]);
    expect(sent[0].text).toBe('Hello\n\n-- \nBranch One');
  });
});
