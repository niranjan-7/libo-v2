/** Replacements, condition alerts, stocktakes and the weeding report, over HTTP. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

interface Copy {
  copyId: string;
  barcode: string;
  editionId: string;
  shelfId: string;
}

describe('Looking after copies over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let copies: Copy[];

  const send = (user: TestUser, method: 'get' | 'post', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const one = async (sql: string, ...params: unknown[]) => (await db.query(sql, params))[0];
  const copyRow = (id: string) => one(`SELECT * FROM "book_copies" WHERE "copy_id" = $1`, id);
  const checkout = async (copy: Copy, reader = fx.readerA) =>
    (await send(fx.librarian, 'post', '/circulation/checkout', { barcode: copy.barcode, readerUserId: reader.userId }).expect(201))
      .body.loanId as string;
  const giveBack = (copy: Copy, more: object = {}) =>
    send(fx.librarian, 'post', '/circulation/return', { barcode: copy.barcode, ...more }).expect(201);
  const request = async (copy: Copy, more: object = {}) =>
    (await send(fx.librarian, 'post', '/replacements', { copyId: copy.copyId, reason: 'WORN', ...more }).expect(201)).body;
  const alerts = async () => (await send(fx.librarian, 'get', '/condition-alerts').expect(200)).body;

  beforeAll(async () => {
    fx = await createHttpFixture('care');
    await fx.seedDemo(fx.lib1);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
  });
  afterAll(() => fx.teardown());

  beforeEach(async () => {
    for (const table of ['stocktakes', 'copy_replacements', 'copy_history', 'fines', 'loans', 'reservations']) {
      await db.query(`DELETE FROM "${table}"`);
    }
    await db.query(`DELETE FROM "book_copies" WHERE "barcode" LIKE 'NEW-%'`);
    await db.query(
      `UPDATE "book_copies" SET "status" = 'AVAILABLE', "condition" = 'GOOD', "current_location_id" = "home_location_id",
         "updated_at" = NOW() - INTERVAL '1 day', "created_at" = NOW() - INTERVAL '30 days'`,
    );
    copies = await db.query(
      `SELECT MIN(c."copy_id"::text) AS "copyId", MIN(c."barcode") AS "barcode", c."edition_id" AS "editionId",
              MIN(c."home_location_id"::text) AS "shelfId"
       FROM "book_copies" c WHERE c."library_id" = $1 GROUP BY c."edition_id" HAVING COUNT(*) = 1 ORDER BY 2`,
      [fx.lib1],
    );
    expect(copies.length).toBeGreaterThanOrEqual(3);
  });

  describe('replacements', () => {
    it('go from request to the new copy taking over the shelf and the hold', async () => {
      const [copy] = copies;
      const hold = (await send(fx.readerA, 'post', '/circulation/reservations', { editionId: copy.editionId }).expect(201)).body;
      const before = await copyRow(copy.copyId);
      const { replacementId, estimatedCost, status } = await request(copy, { notes: 'Loose pages' });
      expect(status).toBe('REQUESTED');
      const { cost } = await one(`SELECT "replacement_cost"::float AS "cost" FROM "book_editions" WHERE "edition_id" = $1`, copy.editionId);
      expect(estimatedCost).toBe(cost);
      await send(fx.librarian, 'post', '/replacements', { copyId: copy.copyId, reason: 'WORN' }).expect(409);

      const step = (user: TestUser, action: string, body: object = {}) =>
        send(user, 'post', `/replacements/${replacementId}/${action}`, body);
      await step(fx.librarian, 'approve').expect(403);
      await step(fx.librarian, 'order').expect(409);
      await step(fx.owner, 'approve').expect(200);
      await step(fx.librarian, 'order').expect(200);
      expect((await send(fx.librarian, 'get', '/replacements').expect(200)).body).toMatchObject({ openCount: 1, openCost: cost });

      await step(fx.librarian, 'receive', { barcode: copy.barcode.toLowerCase() }).expect(409);
      const done = await step(fx.librarian, 'receive', { barcode: 'NEW-1' }).expect(200);
      expect(done.body).toMatchObject({ status: 'RECEIVED', newBarcode: 'NEW-1' });
      expect((await copyRow(copy.copyId)).status).toBe('WITHDRAWN');
      const fresh = await one(`SELECT * FROM "book_copies" WHERE "barcode" = 'NEW-1'`);
      expect(fresh).toMatchObject({ status: 'ON_HOLD', condition: 'NEW', home_location_id: before.home_location_id });
      expect(await one(`SELECT * FROM "reservations" WHERE "reservation_id" = $1`, hold.reservationId)).toMatchObject({
        assigned_copy_id: fresh.copy_id,
        status: 'ALLOCATED',
      });
      expect((await send(fx.librarian, 'get', '/replacements')).body.openCount).toBe(0);
      expect((await send(fx.librarian, 'get', '/replacements?show=closed')).body.items).toHaveLength(1);
      const history = (await send(fx.librarian, 'get', `/copies/${copy.copyId}/history`).expect(200)).body;
      expect(history.map((h: any) => h.kind)).toEqual(['REPLACED', 'REPLACEMENT_REQUESTED']);
      const csv = await send(fx.librarian, 'get', '/reports/replacements.csv').expect(200);
      expect(csv.text).toContain('NEW-1');
    });

    it('can be cancelled with a reason and raised again, leaving the copy as it was', async () => {
      const [copy] = copies;
      const { replacementId } = await request(copy);
      await send(fx.librarian, 'post', `/replacements/${replacementId}/cancel`, { reason: ' ' }).expect(400);
      await send(fx.librarian, 'post', `/replacements/${replacementId}/cancel`, { reason: 'Mended' }).expect(200);
      expect((await copyRow(copy.copyId)).status).toBe('AVAILABLE');
      expect(await one(`SELECT * FROM "system_audit_logs" WHERE "action" = 'REPLACEMENT_CANCELLED'`)).toBeDefined();
      await request(copy);
    });

    it('can start from a return, and go away when the return is undone', async () => {
      const [copy] = copies;
      const loanId = await checkout(copy);
      await giveBack(copy, { condition: 'DAMAGED', requestReplacement: true });
      const { items } = (await send(fx.librarian, 'get', '/replacements')).body;
      expect(items).toMatchObject([{ reason: 'DAMAGED', source: 'RETURN' }]);
      await send(fx.librarian, 'post', `/circulation/loans/${loanId}/undo-return`).expect(200);
      expect((await send(fx.librarian, 'get', '/replacements')).body.items).toHaveLength(0);
      expect(await one(`SELECT COUNT(*)::int AS "n" FROM "copy_history"`)).toEqual({ n: 0 });
    });

    it('can start from a lost loan, which also ends its late fines', async () => {
      const [copy] = copies;
      const loanId = await checkout(copy);
      await db.query(`UPDATE "loans" SET "due_at" = NOW() - INTERVAL '3 days' WHERE "loan_id" = $1`, [loanId]);
      const lost = () => send(fx.librarian, 'post', `/circulation/loans/${loanId}/lost`, { requestReplacement: true });
      await lost().expect(200);
      await lost().expect(409);
      expect((await copyRow(copy.copyId)).status).toBe('LOST');
      expect((await send(fx.librarian, 'get', '/replacements')).body.items).toMatchObject([{ reason: 'LOST', source: 'LOST_LOAN' }]);
      await send(fx.owner, 'post', '/fines/generate-overdue').expect(200);
      expect(await one(`SELECT COUNT(*)::int AS "n" FROM "fines"`)).toEqual({ n: 0 });
    });

    it('waits for a copy that is still on loan', async () => {
      const [copy] = copies;
      await checkout(copy);
      const { replacementId } = await request(copy);
      await send(fx.owner, 'post', `/replacements/${replacementId}/approve`).expect(200);
      await send(fx.librarian, 'post', `/replacements/${replacementId}/receive`, { barcode: 'NEW-2' }).expect(409);
    });

    it('are for staff only', async () => {
      for (const path of ['/replacements', '/condition-alerts', '/weeding', '/stocktakes']) {
        await send(fx.readerA, 'get', path).expect(403);
      }
    });
  });

  describe('condition alerts', () => {
    const wearOut = async (copy: Copy) => {
      for (const condition of ['MINOR_WEAR', 'DAMAGED']) {
        await checkout(copy);
        await giveBack(copy, { condition });
      }
    };

    it('flag a copy that got worse twice, until staff deal with it', async () => {
      const [copy, other] = copies;
      // New to good is ordinary use, so only one of these counts.
      for (const condition of ['NEW', 'GOOD', 'DAMAGED']) {
        await checkout(other);
        await giveBack(other, { condition });
      }
      await wearOut(copy);
      expect(await alerts()).toMatchObject([{ barcode: copy.barcode, timesWorse: 2, timesDamaged: 1 }]);

      const resolve = (body: object) => send(fx.librarian, 'post', `/condition-alerts/${copy.copyId}`, body);
      await resolve({ decision: 'DISMISSED' }).expect(400);
      await resolve({ decision: 'REPAIRED', condition: 'GOOD', note: 'New spine' }).expect(200);
      expect(await alerts()).toEqual([]);
      expect((await copyRow(copy.copyId)).condition).toBe('GOOD');

      await wearOut(copy);
      await resolve({ decision: 'REPLACE' }).expect(200);
      expect(await alerts()).toEqual([]);
      expect((await send(fx.librarian, 'get', '/replacements')).body.items).toMatchObject([{ source: 'CONDITION_ALERT' }]);
    });
  });

  describe('stocktake', () => {
    it('counts a shelf, can be left and resumed, and fixes what it found', async () => {
      const [home] = copies;
      const onShelf: Copy[] = await db.query(
        `SELECT "copy_id" AS "copyId", "barcode" FROM "book_copies" WHERE "home_location_id" = $1 ORDER BY "barcode"`,
        [home.shelfId],
      );
      const stray = await one(
        `SELECT "copy_id", "barcode" FROM "book_copies" WHERE "library_id" = $1 AND "home_location_id" <> $2 LIMIT 1`,
        fx.lib1, home.shelfId,
      );
      const { stocktakeId } = (await send(fx.librarian, 'post', '/stocktakes', { shelfId: home.shelfId }).expect(201)).body;
      await send(fx.librarian, 'post', '/stocktakes', { shelfId: home.shelfId }).expect(409);
      const scan = async (barcode: string) =>
        (await send(fx.librarian, 'post', `/stocktakes/${stocktakeId}/scans`, { barcode }).expect(200)).body.result;

      expect(await scan(onShelf[0].barcode.toLowerCase())).toBe('FOUND');
      expect(await scan(onShelf[0].barcode)).toBe('FOUND');
      expect(await scan(stray.barcode)).toBe('MISPLACED');
      expect(await scan('NO-SUCH-BOOK')).toBe('UNKNOWN');
      const missing = onShelf.length - 1;
      const open = (await send(fx.admin, 'get', `/stocktakes/${stocktakeId}`).expect(200)).body;
      expect(open.counts).toEqual({ FOUND: 1, MISPLACED: 1, UNKNOWN: 1, WRONG_STATUS: 0, MISSING: missing });

      const finish = () =>
        send(fx.librarian, 'post', `/stocktakes/${stocktakeId}/complete`, { markMissingLost: true, moveMisplaced: true });
      const done = (await finish().expect(200)).body;
      expect(done).toMatchObject({ status: 'COMPLETED', markedLost: missing, moved: 1 });
      expect((await copyRow(stray.copy_id)).home_location_id).toBe(home.shelfId);
      for (const c of onShelf.slice(1)) expect((await copyRow(c.copyId)).status).toBe('LOST');
      await finish().expect(409);
      const saved = (await send(fx.librarian, 'get', `/stocktakes/${stocktakeId}`)).body;
      expect(saved.items).toHaveLength(2 + missing);
    });

    it("needs a shelf for each scan of the whole branch, and doesn't call lent or just-returned copies missing", async () => {
      const [lent, returned, inUse] = copies;
      await checkout(lent);
      const { stocktakeId } = (await send(fx.librarian, 'post', '/stocktakes', {}).expect(201)).body;
      await checkout(returned);
      await giveBack(returned);
      const scan = (body: object) => send(fx.librarian, 'post', `/stocktakes/${stocktakeId}/scans`, body);
      await scan({ barcode: inUse.barcode }).expect(400);
      expect((await scan({ barcode: lent.barcode, shelfId: lent.shelfId }).expect(200)).body.result).toBe('WRONG_STATUS');
      const { items } = (await send(fx.librarian, 'get', `/stocktakes/${stocktakeId}`)).body;
      const missing = items.filter((i: any) => i.result === 'MISSING').map((i: any) => i.barcode);
      expect(missing).toContain(inUse.barcode);
      expect(missing).not.toContain(lent.barcode);
      expect(missing).not.toContain(returned.barcode);
      await send(fx.librarian, 'post', `/stocktakes/${stocktakeId}/cancel`).expect(200);
      expect((await copyRow(inUse.copyId)).status).toBe('AVAILABLE');
    });
  });

  it('suggests copies to weed: unused, damaged or more than needed', async () => {
    const [old, damaged] = copies;
    const several = await one(
      `SELECT "edition_id", COUNT(*)::int AS "n" FROM "book_copies" WHERE "library_id" = $1
       GROUP BY "edition_id" HAVING COUNT(*) > 1 LIMIT 1`,
      fx.lib1,
    );
    await db.query(`UPDATE "book_copies" SET "created_at" = NOW() - INTERVAL '3 years' WHERE "copy_id" = $1`, [old.copyId]);
    await db.query(`UPDATE "book_copies" SET "condition" = 'DAMAGED' WHERE "copy_id" = $1`, [damaged.copyId]);
    await db.query(`UPDATE "book_copies" SET "created_at" = NOW() - INTERVAL '18 months' WHERE "edition_id" = $1`, [several.edition_id]);
    const list = (await send(fx.librarian, 'get', '/weeding').expect(200)).body;
    const reasons = (id: string) => list.find((c: any) => c.copyId === id)?.reasons;
    expect(reasons(old.copyId)).toEqual(['UNUSED']);
    expect(reasons(damaged.copyId)).toEqual(['DAMAGED']);
    // One copy is always kept.
    expect(list.filter((c: any) => c.reasons.includes('SURPLUS'))).toHaveLength(several.n - 1);
    const csv = await send(fx.librarian, 'get', '/reports/weeding.csv').expect(200);
    expect(csv.text).toContain('More copies than needed');
  });
});
