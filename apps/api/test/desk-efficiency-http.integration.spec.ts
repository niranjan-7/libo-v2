/** Undo, batch actions and quick-find at the desk, over HTTP. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

interface Copy {
  copyId: string;
  barcode: string;
  bookId: string;
  editionId: string;
}

describe('Desk efficiency over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  /** One copy each of different books */
  let copies: Copy[];

  const send = (user: TestUser, method: 'get' | 'post' | 'put', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const checkout = async (copy: Copy, reader = fx.readerA) =>
    (await send(fx.librarian, 'post', '/circulation/checkout', { barcode: copy.barcode, readerUserId: reader.userId }).expect(201))
      .body.loanId as string;
  const giveBack = (copy: Copy, condition?: string) =>
    send(fx.librarian, 'post', '/circulation/return', { barcode: copy.barcode, condition }).expect(201);
  const hold = async (copy: Copy, reader: TestUser) =>
    (await send(reader, 'post', '/circulation/reservations', { editionId: copy.editionId }).expect(201)).body;
  const undo = (what: 'checkout' | 'return', loanId: string, by = fx.librarian) =>
    send(by, 'post', `/circulation/loans/${loanId}/undo-${what}`);
  const one = async (sql: string, ...params: unknown[]) => (await db.query(sql, params))[0];
  const copyRow = (c: Copy) => one(`SELECT * FROM "book_copies" WHERE "copy_id" = $1`, c.copyId);
  const loanRow = (id: string) => one(`SELECT * FROM "loans" WHERE "loan_id" = $1`, id);
  const reservationRow = (id: string) => one(`SELECT * FROM "reservations" WHERE "reservation_id" = $1`, id);
  const notified = async (key: string) => !!(await one(`SELECT 1 FROM "notifications" WHERE "dedupe_key" = $1`, key));

  beforeAll(async () => {
    fx = await createHttpFixture('desk');
    await fx.seedDemo(fx.lib1);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
  });
  afterAll(() => fx.teardown());

  beforeEach(async () => {
    await db.query(`DELETE FROM "fines"`);
    await db.query(`DELETE FROM "loans"`);
    await db.query(`DELETE FROM "reservations"`);
    await db.query(
      `UPDATE "book_copies" SET "status" = 'AVAILABLE', "condition" = 'GOOD', "current_location_id" = "home_location_id"`,
    );
    // Editions with a single copy, so taking it empties the shelf.
    copies = await db.query(
      `SELECT MIN(c."copy_id"::text) AS "copyId", MIN(c."barcode") AS "barcode",
              MIN(e."book_id"::text) AS "bookId", e."edition_id" AS "editionId"
       FROM "book_copies" c JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       WHERE c."library_id" = $1 GROUP BY e."edition_id" HAVING COUNT(*) = 1 ORDER BY 2`,
      [fx.lib1],
    );
    expect(copies.length).toBeGreaterThanOrEqual(3);
  });

  describe('undo a checkout', () => {
    it('leaves no trace of the loan, and puts the want-to-read entry back', async () => {
      const [copy] = copies;
      const before = await copyRow(copy);
      await send(fx.readerA, 'put', `/wishlist/${copy.bookId}`).expect(204);
      const loanId = await checkout(copy);
      expect((await send(fx.readerA, 'get', '/wishlist')).body).toHaveLength(0);

      await undo('checkout', loanId).expect(200);
      expect(await loanRow(loanId)).toBeUndefined();
      expect(await copyRow(copy)).toMatchObject({ status: 'AVAILABLE', current_location_id: before.current_location_id });
      expect((await send(fx.readerA, 'get', '/wishlist')).body).toHaveLength(1);
      expect(await notified(`notif-loan-${loanId}`)).toBe(false);
      await undo('checkout', loanId).expect(404);

      // Owners and admins read the audit log; the reader's list isn't in it.
      const audit = await send(fx.owner, 'get', '/audit-logs?limit=20').expect(200);
      expect(audit.body.items.map((i: any) => i.action)).toEqual(expect.arrayContaining(['CHECKOUT_BOOK', 'UNDO_CHECKOUT']));
      expect(JSON.stringify(audit.body)).not.toContain('wishlist');
    });

    it('gives the hold back, and it can be checked out again', async () => {
      const [copy] = copies;
      const held = await hold(copy, fx.readerA);
      await send(fx.librarian, 'post', `/circulation/reservations/${held.reservationId}/ready-for-pickup`, {}).expect(201);
      const before = await reservationRow(held.reservationId);
      const copyBefore = await copyRow(copy);

      await undo('checkout', await checkout(copy)).expect(200);
      expect(await reservationRow(held.reservationId)).toEqual(before);
      expect(await copyRow(copy)).toMatchObject({
        status: 'ON_HOLD',
        current_location_id: copyBefore.current_location_id,
      });
      await checkout(copy);
    });

    it('sets the copy aside for someone who asked for it in between', async () => {
      const [copy] = copies;
      const loanId = await checkout(copy);
      const waiting = await hold(copy, fx.readerB);
      expect(waiting.status).toBe('WAITLISTED');
      await undo('checkout', loanId).expect(200);
      expect(await reservationRow(waiting.reservationId)).toMatchObject({
        status: 'ALLOCATED',
        assigned_copy_id: copy.copyId,
      });
      expect((await copyRow(copy)).status).toBe('ON_HOLD');
    });

    it('is refused for someone else, for readers, once the loan changed, and when it is too late', async () => {
      const [copy] = copies;
      const loanId = await checkout(copy);
      await undo('checkout', loanId, fx.readerA).expect(403);
      await undo('checkout', loanId, fx.owner).expect(409);
      await db.query(`UPDATE "loans" SET "extension_count" = 1 WHERE "loan_id" = $1`, [loanId]);
      await undo('checkout', loanId).expect(409);
      await db.query(`UPDATE "loans" SET "extension_count" = 0 WHERE "loan_id" = $1`, [loanId]);
      await db.query(`UPDATE "system_audit_logs" SET "created_at" = NOW() - INTERVAL '2 minutes' WHERE "entity_id" = $1`, [
        loanId,
      ]);
      const late = await undo('checkout', loanId).expect(409);
      expect(late.body.message).toBe("It's too late to undo this.");
      expect((await loanRow(loanId)).status).toBe('ACTIVE');
    });
  });

  describe('undo a return', () => {
    it('reopens the loan as it was and can be returned again', async () => {
      const [copy] = copies;
      const loanId = await checkout(copy);
      await db.query(`UPDATE "loans" SET "status" = 'OVERDUE' WHERE "loan_id" = $1`, [loanId]);
      const waiting = await hold(copy, fx.readerB);
      await giveBack(copy, 'DAMAGED');
      expect((await reservationRow(waiting.reservationId)).status).toBe('ALLOCATED');

      await undo('return', loanId).expect(200);
      expect(await loanRow(loanId)).toMatchObject({ status: 'OVERDUE', returned_at: null });
      expect(await copyRow(copy)).toMatchObject({ status: 'LOANED', condition: 'GOOD', current_location_id: null });
      expect(await reservationRow(waiting.reservationId)).toMatchObject({ status: 'WAITLISTED', assigned_copy_id: null });
      expect(await notified(`notif-return-${loanId}`)).toBe(false);

      await giveBack(copy);
      expect(await notified(`notif-return-${loanId}`)).toBe(true);
    });

    it('is refused once the copy has moved on', async () => {
      const [copy, second] = copies;
      const loanId = await checkout(copy);
      await giveBack(copy);
      await checkout(copy, fx.readerB);
      await undo('return', loanId).expect(409);

      const heldLoan = await checkout(second);
      const waiting = await hold(second, fx.readerB);
      await giveBack(second);
      await send(fx.librarian, 'post', `/circulation/reservations/${waiting.reservationId}/ready-for-pickup`, {}).expect(201);
      await undo('return', heldLoan).expect(409);
      expect((await reservationRow(waiting.reservationId)).status).toBe('READY_FOR_PICKUP');
    });
  });

  describe('waiving fines', () => {
    const fine = async (reader: TestUser, amount: number) =>
      (await send(fx.owner, 'post', '/fines', { readerUserId: reader.userId, fineType: 'DAMAGE_FEE', amount }).expect(201))
        .body.fineId as string;
    const fineRow = (id: string) => one(`SELECT * FROM "fines" WHERE "fine_id" = $1`, id);
    const waiverNotices = (reader: TestUser) =>
      db.query(`SELECT * FROM "notifications" WHERE "user_id" = $1 AND "event_type" = 'FINE_WAIVED'`, [reader.userId]);

    it('waives a batch with one message per reader, and undoes it', async () => {
      const ids = [await fine(fx.readerA, 10), await fine(fx.readerA, 20), await fine(fx.readerB, 5)];
      const res = await send(fx.owner, 'post', '/fines/batch-waive', { fineIds: ids, reason: 'Flood week' }).expect(200);
      expect(res.body).toEqual({ waived: 3, totalWaived: 35 });
      const [notice, ...others] = await waiverNotices(fx.readerA);
      expect(others).toHaveLength(0);
      expect(notice.body).toBe('Your fines of 30.00 were waived by staff. Reason: "Flood week".');
      const audits = await db.query(
        `SELECT 1 FROM "system_audit_logs" WHERE "action" = 'WAIVE_FINE' AND "entity_id" = ANY($1::uuid[])`,
        [ids],
      );
      expect(audits).toHaveLength(3);

      await send(fx.owner, 'post', '/fines/undo-waive', { fineIds: ids }).expect(200);
      expect(await fineRow(ids[1])).toMatchObject({ status: 'UNPAID', outstanding_amount: '20.00' });
      expect(await waiverNotices(fx.readerA)).toHaveLength(0);
      await send(fx.owner, 'post', '/fines/undo-waive', { fineIds: ids }).expect(409);
    });

    it('waives nothing if one is already settled, and is for owners and admins', async () => {
      const ids = [await fine(fx.readerA, 10), await fine(fx.readerA, 20)];
      await send(fx.owner, 'post', `/fines/${ids[0]}/waive`, { reason: 'Goodwill' }).expect(200);
      await send(fx.owner, 'post', '/fines/batch-waive', { fineIds: ids, reason: 'Again' }).expect(400);
      expect((await fineRow(ids[1])).status).toBe('UNPAID');
      await send(fx.librarian, 'post', '/fines/batch-waive', { fineIds: [ids[1]], reason: 'x' }).expect(403);
      await send(fx.owner, 'post', '/fines/batch-waive', { fineIds: [ids[1]], reason: '  ' }).expect(400);
    });
  });

  describe('changing copies in a batch', () => {
    const batch = (body: object, by = fx.librarian) => send(by, 'post', '/inventory/batch', body);
    const ids = (...list: Copy[]) => list.map((c) => c.copyId);

    it('marks copies lost, skips those already lost, and brings them back to whoever is waiting', async () => {
      const [a, b] = copies;
      expect((await batch({ copyIds: ids(a), status: 'LOST' }).expect(200)).body).toEqual({ updated: 1, unchanged: 0 });
      expect((await batch({ copyIds: ids(a, b), status: 'LOST', reason: 'Stock check' }).expect(200)).body).toEqual({
        updated: 1,
        unchanged: 1,
      });
      const audits = await db.query(
        `SELECT "old_value", "new_value" FROM "system_audit_logs" WHERE "action" = 'UPDATE_COPY' AND "entity_id" = $1`,
        [b.copyId],
      );
      expect(audits).toEqual([
        { old_value: { status: 'AVAILABLE' }, new_value: { barcode: b.barcode, status: 'LOST', reason: 'Stock check' } },
      ]);

      const waiting = await hold(a, fx.readerA);
      expect(waiting.status).toBe('WAITLISTED');
      await batch({ copyIds: ids(a, b), status: 'AVAILABLE' }).expect(200);
      expect((await copyRow(a)).status).toBe('ON_HOLD');
      expect((await reservationRow(waiting.reservationId)).status).toBe('ALLOCATED');
      expect((await copyRow(b)).status).toBe('AVAILABLE');
    });

    it('changes nothing when a copy is on loan, and names it', async () => {
      const [a, b] = copies;
      await checkout(b);
      const res = await batch({ copyIds: ids(a, b), status: 'WITHDRAWN' }).expect(409);
      expect(res.body.message).toContain(b.barcode);
      expect((await copyRow(a)).status).toBe('AVAILABLE');
    });

    it('moves copies to a shelf, leaving one on loan where it is, and changes condition', async () => {
      const [a, b] = copies;
      await checkout(b);
      const shelves = (await send(fx.librarian, 'get', '/locations/shelves').expect(200)).body;
      const home = (await copyRow(a)).home_location_id;
      const target = shelves.find((s: any) => s.locationId !== home && !s.code.startsWith('X')).locationId;
      await batch({ copyIds: ids(a, b), homeLocationId: target }).expect(200);
      expect(await copyRow(a)).toMatchObject({ home_location_id: target, current_location_id: target });
      expect(await copyRow(b)).toMatchObject({ home_location_id: target, current_location_id: null, status: 'LOANED' });

      await batch({ copyIds: ids(a, b), condition: 'MINOR_WEAR' }).expect(200);
      expect((await copyRow(b)).condition).toBe('MINOR_WEAR');
      await batch({ copyIds: ids(a), homeLocationId: a.copyId }).expect(404);
    });

    it('refuses readers, unknown copies, and none or two changes at once', async () => {
      const [a] = copies;
      await batch({ copyIds: ids(a), status: 'LOST' }, fx.readerA).expect(403);
      await batch({ copyIds: [a.copyId, fx.orgId], status: 'LOST' }).expect(404);
      await batch({ copyIds: ids(a) }).expect(400);
      await batch({ copyIds: ids(a), status: 'LOST', condition: 'GOOD' }).expect(400);
      await batch({ copyIds: ids(a), status: 'LOANED' }).expect(400);
      expect((await copyRow(a)).status).toBe('AVAILABLE');
    });
  });

  describe('quick-find', () => {
    const find = async (q: string, by = fx.librarian) =>
      (await send(by, 'get', `/quick-find?q=${encodeURIComponent(q)}`).expect(200)).body;

    it('finds a member by name, email or card', async () => {
      const card = (await send(fx.readerA, 'get', '/card/me').expect(200)).body.cardNumber as string;
      for (const q of [fx.readerA.email, 'READERA', card, card.replace('-', '').toLowerCase(), card.slice(0, 4)]) {
        const { readers } = await find(q);
        expect(readers[0]).toMatchObject({ userId: fx.readerA.userId, email: fx.readerA.email, cardNumber: card });
      }
      // Belongs to another organization
      expect((await find(fx.otherOwner.email)).readers).toEqual([]);
    });

    it('finds books by title or ISBN, and copies by barcode', async () => {
      const { title, isbn } = await one(
        `SELECT b."title", e."isbn" FROM "books" b JOIN "book_editions" e ON e."book_id" = b."book_id"
         WHERE b."book_id" = $1`,
        copies[0].bookId,
      );
      for (const q of [title.slice(0, 5), isbn, isbn.replace(/-/g, ''), isbn.replace(/-/g, '').slice(0, 11)]) {
        expect((await find(q)).books.map((b: any) => b.bookId)).toContain(copies[0].bookId);
      }
      const scanned = await find(copies[1].barcode.toLowerCase());
      expect(scanned.copies[0]).toMatchObject({ barcode: copies[1].barcode, status: 'AVAILABLE' });
      expect(await find('%%')).toEqual({ copies: [], readers: [], books: [] });
      expect(await find('a')).toEqual({ copies: [], readers: [], books: [] });
    });

    it('is for staff only', async () => {
      await send(fx.readerA, 'get', '/quick-find?q=dune').expect(403);
    });
  });
});
