/** Purchase suggestions, transfers between branches and the self-checkout kiosk. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { BookLookupService } from '../src/modules/catalog/book-lookup.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

describe('Workflows over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  const shelf: Record<string, string> = {};
  let n = 0;

  const sendTo = (lib: string, user: TestUser, method: 'get' | 'post' | 'put' | 'delete', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', p: string, body?: object) =>
    sendTo(fx.lib1, user, method, p, body);
  const messages = async (user: TestUser, eventType: string) =>
    (await db.query(`SELECT "title" FROM "notifications" WHERE "user_id" = $1 AND "event_type" = $2 ORDER BY "created_at"`, [user.userId, eventType]))
      .map((m: any) => m.title);

  /** A book with one copy on the shelf of each library given. */
  const addBook = async (title: string, copies: { lib: string; barcode: string }[]) => {
    await db.query(`INSERT INTO "publishers" ("name") VALUES ('Test Press') ON CONFLICT DO NOTHING`);
    const [{ book_id: bookId }] = await db.query(`INSERT INTO "books" ("title") VALUES ($1) RETURNING "book_id"`, [title]);
    const [{ edition_id: editionId }] = await db.query(
      `INSERT INTO "book_editions" ("book_id", "publisher_id", "isbn")
       SELECT $1, "publisher_id", $2 FROM "publishers" WHERE "name" = 'Test Press' RETURNING "edition_id"`,
      [bookId, `97800000${10000 + n++}`],
    );
    for (const { lib, barcode } of copies) {
      await db.query(
        `INSERT INTO "book_copies" ("edition_id", "library_id", "barcode", "home_location_id", "current_location_id", "created_at")
         VALUES ($1, $2, $3, $4, $4, NOW() - INTERVAL '3 years')`,
        [editionId, lib, barcode, shelf[lib]],
      );
    }
    return { bookId, editionId } as { bookId: string; editionId: string };
  };
  const copyRow = async (barcode: string, lib: string) =>
    (await db.query(`SELECT * FROM "book_copies" WHERE "barcode" = $1 AND "library_id" = $2`, [barcode, lib]))[0];

  beforeAll(async () => {
    fx = await createHttpFixture('workflows');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    for (const lib of [fx.lib1, fx.lib2]) {
      const [floor] = await db.query(
        `INSERT INTO "library_floors" ("library_id", "name", "floor_number") VALUES ($1, 'Test', 99) RETURNING "floor_id"`,
        [lib],
      );
      const [row] = await db.query(
        `INSERT INTO "locations" ("library_id", "floor_id", "location_type", "code", "name")
         VALUES ($1, $2, 'SHELF', 'T-S1', 'Test shelf') RETURNING "location_id"`,
        [lib, floor.floor_id],
      );
      shelf[lib] = row.location_id;
    }
    // No test may ask Open Library.
    const lookups = fx.app.get(BookLookupService, { strict: false });
    jest.spyOn(Object.getPrototypeOf(lookups), 'lookupIsbn').mockImplementation(async (...args: unknown[]) => ({
      isbn: args[0] as string,
      found: args[0] === '9780441172719',
      title: args[0] === '9780441172719' ? 'Dune' : undefined,
      authors: args[0] === '9780441172719' ? ['Frank Herbert'] : [],
    }));
    jest.spyOn(Object.getPrototypeOf(lookups), 'findCover').mockResolvedValue(null);
  }, 60_000);
  afterAll(async () => {
    jest.restoreAllMocks();
    await fx?.teardown();
  });

  describe('purchase suggestions', () => {
    const list = async (user: TestUser, show = 'open') => (await send(user, 'get', `/suggestions?show=${show}`).expect(200)).body;

    it('refuses what the library has, and turns a repeat into a vote', async () => {
      await addBook('Owned Already', [{ lib: fx.lib1, barcode: 'OWN-1' }]);
      await addBook('Only Elsewhere', [{ lib: fx.lib2, barcode: 'ELSE-1' }]);
      await send(fx.readerA, 'post', '/suggestions', {}).expect(400);
      await send(fx.readerA, 'post', '/suggestions', { isbn: '123' }).expect(400);
      await send(fx.readerA, 'post', '/suggestions', { isbn: '9780000000000' }).expect(400);
      await send(fx.readerA, 'post', '/suggestions', { title: ' owned  ALREADY ' }).expect(409);
      await send(fx.otherOwner, 'get', '/suggestions').expect(403);

      const elsewhere = await send(fx.readerA, 'post', '/suggestions', { title: 'Only Elsewhere' }).expect(201);
      await send(fx.readerA, 'delete', `/suggestions/${elsewhere.body.suggestion.suggestionId}/vote`).expect(204);
      expect(await list(fx.readerA)).toEqual([]);

      const first = await send(fx.readerA, 'post', '/suggestions', { isbn: '978-0-441-17271-9', reason: 'For my club' }).expect(201);
      expect(first.body).toMatchObject({
        alreadySuggested: false,
        suggestion: { title: 'Dune', author: 'Frank Herbert', votes: 1, voted: true, reason: 'For my club', suggestedByName: null },
      });
      const [repeat, again] = await Promise.all([
        send(fx.readerB, 'post', '/suggestions', { title: 'dune', author: 'frank herbert' }),
        send(fx.readerB, 'post', '/suggestions', { title: 'DUNE' }),
      ]);
      for (const { body } of [repeat, again]) {
        expect(body).toMatchObject({ alreadySuggested: true, suggestion: { votes: 2, reason: null } });
      }
      // The same title by someone else is another book.
      const other = await send(fx.readerB, 'post', '/suggestions', { title: 'Dune', author: 'Someone Else' }).expect(201);
      expect(other.body.alreadySuggested).toBe(false);
      await send(fx.readerB, 'delete', `/suggestions/${other.body.suggestion.suggestionId}/vote`).expect(204);
      expect((await list(fx.librarian))[0].suggestedByName).toMatch(/^readera/);
    });

    it('is decided by staff, closed by the import, and everyone who asked is told', async () => {
      const [{ suggestionId }] = await list(fx.readerA);
      const { body } = await send(fx.readerA, 'post', '/suggestions', { title: 'Too Expensive' }).expect(201);
      const declined = body.suggestion.suggestionId;
      await send(fx.readerA, 'post', `/suggestions/${suggestionId}/decide`, { decision: 'APPROVE' }).expect(403);
      await send(fx.librarian, 'post', `/suggestions/${declined}/decide`, { decision: 'DECLINE', note: ' ' }).expect(400);
      await send(fx.librarian, 'post', `/suggestions/${declined}/decide`, { decision: 'DECLINE', note: 'Over budget' }).expect(200);
      await send(fx.librarian, 'post', `/suggestions/${declined}/decide`, { decision: 'APPROVE' }).expect(409);
      expect(await list(fx.readerA, 'closed')).toMatchObject([{ title: 'Too Expensive', decisionNote: 'Over budget' }]);
      expect(await list(fx.readerB, 'closed')).toEqual([]);

      await send(fx.librarian, 'post', `/suggestions/${suggestionId}/decide`, { decision: 'APPROVE' }).expect(200);
      await send(fx.readerB, 'delete', `/suggestions/${suggestionId}/vote`).expect(409);
      // Only this library's import closes it.
      const row = { isbn: '9780441172719', title: 'Dune', authors: ['Frank Herbert'], copies: 1 };
      const imported = await send(fx.librarian, 'post', '/catalog/import', { rows: [{ ...row, suggestionId }], findCovers: false });
      expect(imported.body).toMatchObject({ created: 1, failed: 0 });
      const [received] = await list(fx.readerB, 'closed');
      expect(received).toMatchObject({ status: 'RECEIVED', bookId: imported.body.results[0].bookId });
      for (const reader of [fx.readerA, fx.readerB]) {
        expect(await messages(reader, 'SUGGESTION_APPROVED')).toEqual(['On order: Dune']);
        expect(await messages(reader, 'SUGGESTION_RECEIVED')).toEqual(['Now in the library: Dune']);
      }
      expect(await messages(fx.readerB, 'SUGGESTION_DECLINED')).toEqual([]);
    });
  });

  describe('transfers', () => {
    it('brings a copy from another branch for a hold, asked for and received by one side and sent by the other', async () => {
      const { bookId, editionId } = await addBook('Shared Book', [{ lib: fx.lib2, barcode: 'SH-1' }]);
      const hold = await send(fx.readerA, 'post', '/circulation/reservations', { editionId }).expect(201);
      expect(hold.body.status).toBe('WAITLISTED');
      const { reservationId } = hold.body;

      await send(fx.readerA, 'get', '/transfers').expect(403);
      await sendTo(fx.lib2, fx.librarian, 'get', '/transfers').expect(403); // staff of the other branch only
      const { body: spare } = await send(fx.librarian, 'get', `/transfers/availability?bookId=${bookId}`).expect(200);
      expect(spare).toMatchObject([{ libraryId: fx.lib2, editionId, available: 1 }]);

      const ask = { editionId, fromLibraryId: fx.lib2, reservationId };
      await send(fx.librarian, 'post', '/transfers', { ...ask, fromLibraryId: fx.lib1 }).expect(400);
      const both = await Promise.all([
        send(fx.librarian, 'post', '/transfers', ask),
        send(fx.librarian, 'post', '/transfers', { editionId, fromLibraryId: fx.lib2 }),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]); // one copy, one promise
      let { transferId } = both.find((r) => r.status === 201)!.body;
      if (!both.find((r) => r.status === 201)!.body.reservationId) {
        await send(fx.librarian, 'post', `/transfers/${transferId}/cancel`, { reason: 'Wrong one' }).expect(200);
        ({ transferId } = (await send(fx.librarian, 'post', '/transfers', ask).expect(201)).body);
      }

      await send(fx.librarian, 'post', `/transfers/${transferId}/send`, { barcode: 'SH-1' }).expect(403);
      await sendTo(fx.lib2, fx.owner, 'post', `/transfers/${transferId}/send`, { barcode: 'ELSE-1' }).expect(409);
      await sendTo(fx.lib2, fx.owner, 'post', `/transfers/${transferId}/send`, { barcode: 'SH-1' }).expect(200);
      expect(await messages(fx.librarian, 'TRANSFER_IN_TRANSIT')).toHaveLength(1);

      // Nothing else can happen to it on the way.
      const copy = await copyRow('SH-1', fx.lib2);
      expect(copy).toMatchObject({ status: 'IN_TRANSIT', current_location_id: null });
      await sendTo(fx.lib2, fx.owner, 'post', '/circulation/return', { barcode: 'SH-1' }).expect(409);
      await sendTo(fx.lib2, fx.owner, 'post', '/circulation/checkout', { barcode: 'SH-1', readerUserId: fx.owner.userId }).expect(409);
      await sendTo(fx.lib2, fx.owner, 'post', '/replacements', { copyId: copy.copy_id, reason: 'WORN' }).expect(409);
      await sendTo(fx.lib2, fx.owner, 'post', '/inventory/batch', { copyIds: [copy.copy_id], status: 'LOST' }).expect((r) => expect([404, 409]).toContain(r.status));
      expect((await copyRow('SH-1', fx.lib2)).status).toBe('IN_TRANSIT');

      await sendTo(fx.lib2, fx.owner, 'post', `/transfers/${transferId}/receive`, { shelfId: shelf[fx.lib2] }).expect(403);
      await send(fx.librarian, 'post', `/transfers/${transferId}/cancel`, { reason: 'x' }).expect(403);
      await send(fx.librarian, 'post', `/transfers/${transferId}/receive`, { shelfId: shelf[fx.lib2] }).expect(404);
      const { body: received } = await send(fx.librarian, 'post', `/transfers/${transferId}/receive`, { shelfId: shelf[fx.lib1] }).expect(200);
      expect(received).toMatchObject({ barcode: 'SH-1', shelfCode: 'T-S1', onHold: true, transfer: { status: 'RECEIVED', direction: 'IN' } });
      const { body: holds } = await send(fx.readerA, 'get', '/circulation/reservations').expect(200);
      expect(holds.items.find((r: any) => r.reservationId === reservationId)).toMatchObject({ status: 'ALLOCATED', assignedBarcode: 'SH-1' });
      const moved = await copyRow('SH-1', fx.lib1);
      expect(moved.home_location_id).toBe(shelf[fx.lib1]);
      const { body: history } = await send(fx.librarian, 'get', `/copies/${moved.copy_id}/history`).expect(200);
      expect(history).toMatchObject([{ kind: 'TRANSFERRED', note: 'From Branch Two' }]);
      await send(fx.librarian, 'post', `/transfers/${transferId}/receive`, { shelfId: shelf[fx.lib1] }).expect(409);
    });

    it('sends a copy unasked, needs a new label when the barcode is taken, and can be taken back', async () => {
      const { bookId } = await addBook('Spare Book', [{ lib: fx.lib1, barcode: 'SAME-1' }, { lib: fx.lib2, barcode: 'SAME-1' }]);
      const push = { barcode: 'SAME-1', toLibraryId: fx.lib2 };
      await send(fx.readerA, 'post', '/transfers/send', push).expect(403);
      await send(fx.librarian, 'post', '/transfers/send', { ...push, toLibraryId: fx.otherLib }).expect(404);
      const first = await send(fx.librarian, 'post', '/transfers/send', push).expect(201);
      await send(fx.librarian, 'post', '/transfers/send', push).expect(409);
      await send(fx.librarian, 'post', `/transfers/${first.body.transferId}/cancel`, { reason: 'Still needed' }).expect(200);
      expect(await copyRow('SAME-1', fx.lib1)).toMatchObject({ status: 'AVAILABLE', current_location_id: shelf[fx.lib1] });

      const { body } = await send(fx.librarian, 'post', '/transfers/send', push).expect(201);
      const receive = (extra = {}) =>
        sendTo(fx.lib2, fx.owner, 'post', `/transfers/${body.transferId}/receive`, { shelfId: shelf[fx.lib2], ...extra });
      expect((await receive().expect(409)).body.message).toContain('already has the barcode SAME-1');
      await receive({ barcode: 'SAME-2' }).expect(200);
      expect(await copyRow('SAME-2', fx.lib2)).toMatchObject({ status: 'AVAILABLE', home_location_id: shelf[fx.lib2] });
      expect((await send(fx.librarian, 'get', `/transfers/availability?bookId=${bookId}`)).body[0].available).toBe(2);
      const { body: closed } = await send(fx.librarian, 'get', '/transfers?show=closed').expect(200);
      expect(closed.items.map((t: any) => t.status)).toEqual(expect.arrayContaining(['RECEIVED', 'CANCELLED']));
      expect(closed.branches).toEqual([{ libraryId: fx.lib2, name: 'Branch Two' }]);
    });
  });

  describe('kiosk', () => {
    const kiosk = (cookie: string, method: 'get' | 'post', p: string, body?: object) => {
      const req = fx.api()[method](`/api/v1${p}`).set('Cookie', cookie).set('X-Requested-With', 'test');
      return body ? req.send(body) : req;
    };
    const start = async (user: TestUser) => {
      const res = await send(user, 'post', '/kiosks', { pin: '2468' }).expect(204);
      return (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    };
    const cardOf = async (user: TestUser) =>
      (await db.query(`SELECT "card_number" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [fx.lib1, user.userId]))[0]
        .card_number as string;

    it('checks a reader out, and opens nothing else in the app', async () => {
      await send(fx.readerB, 'post', '/kiosks', { pin: '2468' }).expect(403);
      await send(fx.librarian, 'post', '/kiosks', { pin: '12' }).expect(400);
      const cookie = await start(fx.librarian);
      for (const path of ['/auth/me', '/organizations', fx.libPath(fx.orgId, fx.lib1, '/circulation/loans').replace('/api/v1', '')]) {
        await kiosk(cookie, 'get', path).expect(401);
      }
      await fx.api().get('/api/v1/kiosk').set(fx.auth(fx.librarian)).expect(401);
      expect((await kiosk(cookie, 'get', '/kiosk').expect(200)).body).toEqual({
        libraryName: 'Branch One',
        timezone: 'Asia/Kolkata',
        branding: { displayName: null, accent: null, logo: null },
      });

      await addBook('Self Served', [{ lib: fx.lib1, barcode: 'KIOSK-1' }, { lib: fx.lib2, barcode: 'KIOSK-2' }]);
      const cardNumber = await cardOf(fx.readerB);
      await kiosk(cookie, 'post', '/kiosk/card', { cardNumber: 'nonsense' }).expect(404);
      const { body: reader } = await kiosk(cookie, 'post', '/kiosk/card', { cardNumber: cardNumber.toLowerCase() }).expect(200);
      expect(reader).toEqual({ firstName: 'readerb', loansOut: 0, loanLimit: 5, blocked: null });
      await kiosk(cookie, 'post', '/kiosk/checkout', { cardNumber, barcode: 'KIOSK-2' }).expect(404);
      const { body: loan } = await kiosk(cookie, 'post', '/kiosk/checkout', { cardNumber, barcode: 'KIOSK-1' }).expect(201);
      expect(loan).toMatchObject({ title: 'Self Served', barcode: 'KIOSK-1' });
      const [entry] = await db.query(
        `SELECT "actor_user_id", "new_value" FROM "system_audit_logs" WHERE "action" = 'CHECKOUT_BOOK' ORDER BY "created_at" DESC LIMIT 1`,
      );
      expect(entry).toMatchObject({ actor_user_id: fx.librarian.userId, new_value: { selfCheckout: true } });
    });

    it('turns away readers who owe too much or are suspended', async () => {
      const cookie = await start(fx.owner);
      await addBook('Not Yet', [{ lib: fx.lib1, barcode: 'KIOSK-3' }]);
      const cardNumber = await cardOf(fx.readerB);
      const blocked = async () => (await kiosk(cookie, 'post', '/kiosk/card', { cardNumber }).expect(200)).body.blocked;
      const { body: fine } = await send(fx.owner, 'post', '/fines', { readerUserId: fx.readerB.userId, fineType: 'MANUAL_CHARGE', amount: 100 }).expect(201);
      expect(await blocked()).toBeNull(); // at the limit, not over it
      await db.query(`UPDATE "fines" SET "outstanding_amount" = 100.5 WHERE "fine_id" = $1`, [fine.fineId]);
      expect(await blocked()).toContain('fines');
      await kiosk(cookie, 'post', '/kiosk/checkout', { cardNumber, barcode: 'KIOSK-3' }).expect(403);
      await db.query(`DELETE FROM "fines" WHERE "fine_id" = $1`, [fine.fineId]);
      await db.query(`UPDATE "library_memberships" SET "status" = 'SUSPENDED' WHERE "user_id" = $1`, [fx.readerB.userId]);
      expect(await blocked()).toContain("can't be used");
      await db.query(`UPDATE "library_memberships" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [fx.readerB.userId]);
    });

    it('ends with the PIN, from another device, or when the librarian leaves', async () => {
      const cookie = await start(fx.librarian);
      for (let i = 0; i < 4; i++) {
        expect((await kiosk(cookie, 'post', '/kiosk/exit', { pin: '0000' }).expect(403)).body.message).toBe("That PIN isn't right.");
      }
      await kiosk(cookie, 'post', '/kiosk/exit', { pin: '0000' }).expect(403);
      expect((await kiosk(cookie, 'post', '/kiosk/exit', { pin: '2468' }).expect(403)).body.message).toContain('Try again in 15 minutes');
      await db.query(`UPDATE "kiosk_sessions" SET "locked_until" = NOW() - INTERVAL '1 minute' WHERE "locked_until" IS NOT NULL`);
      const left = await kiosk(cookie, 'post', '/kiosk/exit', { pin: '2468' }).expect(204);
      expect((left.headers['set-cookie'] as unknown as string[])[0]).toMatch(/^auth_token=;/);
      await kiosk(cookie, 'get', '/kiosk').expect(401);

      const second = await start(fx.librarian);
      const { body: running } = await send(fx.owner, 'get', '/kiosks').expect(200);
      await sendTo(fx.lib2, fx.owner, 'delete', `/kiosks/${running[0].kioskId}`).expect(404);
      await send(fx.owner, 'delete', `/kiosks/${running[0].kioskId}`).expect(204);
      await kiosk(second, 'get', '/kiosk').expect(401);

      const third = await start(fx.librarian);
      await db.query(`UPDATE "library_memberships" SET "status" = 'SUSPENDED' WHERE "user_id" = $1`, [fx.librarian.userId]);
      await kiosk(third, 'get', '/kiosk').expect(401);
      await db.query(`UPDATE "library_memberships" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [fx.librarian.userId]);
      await kiosk(third, 'get', '/kiosk').expect(200);
    });
  });
});
