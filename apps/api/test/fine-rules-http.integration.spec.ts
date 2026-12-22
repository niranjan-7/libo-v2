/** Fine rules, amnesties, "read your fines away", waiver requests, and dates that follow the opening days. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { addDays, loadLibraryCalendar } from '../src/modules/opening-hours/library-calendar';

describe('Flexible fines over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let today: string;
  let copies: { copyId: string; barcode: string; editionId: string; format: string }[];

  const send = (user: TestUser, method: 'get' | 'post' | 'put', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const one = async (sql: string, ...params: unknown[]) => (await db.query(sql, params))[0];
  const checkout = async (i: number, reader = fx.readerA) =>
    (await send(fx.librarian, 'post', '/circulation/checkout', { barcode: copies[i].barcode, readerUserId: reader.userId }).expect(201))
      .body;
  const giveBack = (i: number) => send(fx.librarian, 'post', '/circulation/return', { barcode: copies[i].barcode }).expect(201);
  const late = async (i: number, days: number) => {
    const { loanId } = await checkout(i);
    await db.query(`UPDATE "loans" SET "due_at" = NOW() - make_interval(days => $2, hours => 1) WHERE "loan_id" = $1`, [loanId, days]);
    return loanId as string;
  };
  const sweep = async () => (await send(fx.owner, 'post', '/fines/generate-overdue').expect(200)).body;
  const charge = async (amount: number, reader = fx.readerA) =>
    (await send(fx.owner, 'post', '/fines', { readerUserId: reader.userId, fineType: 'DAMAGE_FEE', amount }).expect(201)).body
      .fineId as string;
  const fine = (id: string) =>
    one(`SELECT "status", "outstanding_amount"::float AS "owed" FROM "fines" WHERE "fine_id" = $1`, id);
  const event = (body: object) => send(fx.owner, 'post', '/fines/events', { name: 'Event', startsOn: today, endsOn: today, ...body });
  const rules = (body: object, user = fx.owner) =>
    send(user, 'put', '/fines/rules', { gracePeriodDays: 0, maxPerLoan: null, capAtReplacementCost: false, formatRates: [], ...body });

  beforeAll(async () => {
    fx = await createHttpFixture('rules');
    await fx.seedDemo(fx.lib1);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    today = (await loadLibraryCalendar(db, fx.lib1)).localDate(new Date());
  });
  afterAll(() => fx.teardown());

  beforeEach(async () => {
    for (const table of ['fine_waiver_requests', 'fine_events', 'fines', 'loans', 'reservations', 'library_settings']) {
      await db.query(`DELETE FROM "${table}"`);
    }
    await db.query(`UPDATE "book_copies" SET "status" = 'AVAILABLE', "current_location_id" = "home_location_id"`);
    copies = await db.query(
      `SELECT DISTINCT ON (e."book_id") c."copy_id" AS "copyId", c."barcode", e."edition_id" AS "editionId", e."format"
       FROM "book_copies" c JOIN "book_editions" e ON e."edition_id" = c."edition_id"
       WHERE c."library_id" = $1 ORDER BY e."book_id", c."barcode"`,
      [fx.lib1],
    );
  });

  it('charges under the rules, logs changes to them, and leaves existing fines alone', async () => {
    await rules({}, fx.librarian).expect(403);
    await late(0, 4);
    expect(await sweep()).toMatchObject({ finesGeneratedCount: 4, totalFineAmount: 40 });

    const saved = await rules({ maxPerLoan: 45, formatRates: [{ format: copies[0].format, dailyRate: 7 }] }).expect(200);
    expect(saved.body).toMatchObject({ maxPerLoan: 45, formats: expect.arrayContaining([copies[0].format]) });
    expect(await sweep()).toMatchObject({ finesGeneratedCount: 0 });
    expect(await one(`SELECT SUM("amount")::float AS "sum" FROM "fines"`)).toEqual({ sum: 40 });

    const log = await one(`SELECT * FROM "system_audit_logs" WHERE "action" = 'UPDATE_FINE_RULES'`);
    expect(log).toMatchObject({ old_value: { maxPerLoan: null }, new_value: { maxPerLoan: 45 } });
    await send(fx.owner, 'put', '/circulation/policy', { dailyOverdueFineRate: 12 }).expect(200);
    expect(await one(`SELECT * FROM "system_audit_logs" WHERE "action" = 'UPDATE_CIRCULATION_POLICY'`)).toBeDefined();
  });

  it('holds an amnesty: no fines for its days, and existing ones waived up to an amount', async () => {
    const small = await charge(30);
    const big = await charge(100);
    await event({ kind: 'AMNESTY', waiveUpTo: 50 }).expect(201);
    await event({ kind: 'AMNESTY' }).expect(409);
    expect(await fine(small)).toEqual({ status: 'WAIVED', owed: 0 });
    expect(await fine(big)).toEqual({ status: 'UNPAID', owed: 80 });
    await sweep();
    expect(await fine(big)).toEqual({ status: 'UNPAID', owed: 80 });

    await db.query(`UPDATE "fine_events" SET "starts_on" = "starts_on" - 30`);
    await late(0, 3);
    expect(await sweep()).toMatchObject({ finesGeneratedCount: 0 });

    const [active] = (await send(fx.readerA, 'get', '/fines/events').expect(200)).body;
    expect(active.status).toBe('ACTIVE');
    await send(fx.owner, 'post', `/fines/events/${active.eventId}/cancel`).expect(200);
    expect(await sweep()).toMatchObject({ finesGeneratedCount: 0 });
  });

  it('lets readers read their fines away, up to a limit, once per book, and undoes it with the return', async () => {
    await event({ kind: 'READ_AWAY' }).expect(400);
    await event({ kind: 'READ_AWAY', amountPerBook: 20, maxPerReader: 30 }).expect(201);
    const owed = await charge(100);
    await checkout(0);
    await giveBack(0);
    expect((await fine(owed)).owed).toBe(80);
    await checkout(0);
    await giveBack(0);
    expect((await fine(owed)).owed).toBe(80);
    const { loanId } = await checkout(1);
    await giveBack(1);
    expect((await fine(owed)).owed).toBe(70);
    await send(fx.librarian, 'post', `/circulation/loans/${loanId}/undo-return`).expect(200);
    expect((await fine(owed)).owed).toBe(80);
    await giveBack(1);
    await checkout(2);
    await giveBack(2);
    expect((await fine(owed)).owed).toBe(70);
  });

  describe('waiver requests', () => {
    const ask = (fineIds: string[], user = fx.readerA) =>
      send(user, 'post', '/fines/waiver-requests', { fineIds, message: 'I was in hospital' });
    const decide = (id: string, body: object, user = fx.owner) => send(user, 'post', `/fines/waiver-requests/${id}/decide`, body);

    it('are answered in full, in part or not at all, and the reader is told', async () => {
      const [a, b, c] = [await charge(50), await charge(60), await charge(70)];
      await ask([a], fx.readerB).expect(400);
      const first = (await ask([a]).expect(201)).body;
      await ask([a]).expect(409);
      await decide(first.requestId, { decision: 'APPROVE' }, fx.librarian).expect(403);
      await decide(first.requestId, { decision: 'APPROVE' }).expect(200);
      await decide(first.requestId, { decision: 'APPROVE' }).expect(409);
      expect(await fine(a)).toEqual({ status: 'WAIVED', owed: 0 });

      const second = (await ask([b]).expect(201)).body;
      await decide(second.requestId, { decision: 'PARTLY_APPROVE', amount: 60 }).expect(400);
      const partly = await decide(second.requestId, { decision: 'PARTLY_APPROVE', amount: 45.5 }).expect(200);
      expect(partly.body).toMatchObject({ status: 'PARTLY_APPROVED', amountWaived: 45.5, outstanding: 14.5 });

      const third = (await ask([c]).expect(201)).body;
      await decide(third.requestId, { decision: 'REJECT' }).expect(400);
      await decide(third.requestId, { decision: 'REJECT', note: 'Too long ago' }).expect(200);
      expect(await fine(c)).toEqual({ status: 'UNPAID', owed: 70 });
      const message = await one(`SELECT "body" FROM "notifications" WHERE "dedupe_key" = $1`, `notif-waiver-${third.requestId}`);
      expect(message.body).toContain('Too long ago');
    });

    it('are only shown to their reader and staff', async () => {
      await ask([await charge(50)]).expect(201);
      expect((await send(fx.readerB, 'get', '/fines/waiver-requests').expect(200)).body).toHaveLength(0);
      expect((await send(fx.readerA, 'get', '/fines/waiver-requests').expect(200)).body).toHaveLength(1);
      expect((await send(fx.librarian, 'get', '/fines/waiver-requests').expect(200)).body).toHaveLength(1);
    });
  });

  describe('opening days', () => {
    const open = { opensAt: '09:00', closesAt: '18:00' };
    const hours = (closures: object[]) =>
      send(fx.owner, 'put', '/opening-hours', { weekly: Array(7).fill(open), closures }).expect(200);
    const holiday = (startDate: string, endDate = startDate) => ({ name: 'Holiday', startDate, endDate, yearly: false });

    it('move due dates back when a holiday is removed, and tell the reader', async () => {
      const { loanId, dueAt } = await checkout(0);
      const day = (await loadLibraryCalendar(db, fx.lib1)).localDate(new Date(dueAt));
      const due = async () => new Date((await one(`SELECT "due_at" FROM "loans" WHERE "loan_id" = $1`, loanId)).due_at).getTime();
      expect((await hours([holiday(day, addDays(day, 1))])).body.movedLoans).toBe(1);
      expect(await due()).toBeGreaterThan(Date.parse(dueAt) + 1.5 * 86_400_000);
      expect((await hours([])).body.movedLoans).toBe(1);
      expect(Math.abs((await due()) - Date.parse(dueAt))).toBeLessThan(5000);
      expect(await one(`SELECT 1 AS "x" FROM "notifications" WHERE "event_type" = 'LOAN_DUE_DATE_CHANGED'`)).toBeDefined();
      expect((await hours([])).body.movedLoans).toBe(0);
    });

    it("don't use up a reader's time to collect a hold while the library is closed", async () => {
      await hours([holiday(addDays(today, 1), addDays(today, 2))]);
      const { reservationId } = (
        await send(fx.readerA, 'post', '/circulation/reservations', { editionId: copies[0].editionId }).expect(201)
      ).body;
      const ready = await send(fx.librarian, 'post', `/circulation/reservations/${reservationId}/ready-for-pickup`, {}).expect(201);
      const hoursGiven = (Date.parse(ready.body.pickupDeadlineAt) - Date.now()) / 3_600_000;
      expect(Math.round(hoursGiven)).toBe(72 + 48);
    });
  });

  it('frees the copy on hold when the reader takes a different one, and undo puts it back', async () => {
    const { edition_id: editionId } = await one(
      `SELECT "edition_id" FROM "book_copies" WHERE "library_id" = $1 GROUP BY "edition_id" HAVING COUNT(*) > 1 LIMIT 1`,
      fx.lib1,
    );
    const hold = (await send(fx.readerA, 'post', '/circulation/reservations', { editionId }).expect(201)).body;
    const other = await one(
      `SELECT "barcode" FROM "book_copies" WHERE "edition_id" = $1 AND "copy_id" <> $2 LIMIT 1`, editionId, hold.assignedCopyId,
    );
    const status = async () => (await one(`SELECT "status" FROM "book_copies" WHERE "copy_id" = $1`, hold.assignedCopyId)).status;
    expect(await status()).toBe('ON_HOLD');
    const { loanId } = (
      await send(fx.librarian, 'post', '/circulation/checkout', { barcode: other.barcode, readerUserId: fx.readerA.userId }).expect(201)
    ).body;
    expect(await status()).toBe('AVAILABLE');
    await send(fx.librarian, 'post', `/circulation/loans/${loanId}/undo-checkout`).expect(200);
    expect(await status()).toBe('ON_HOLD');
    expect(await one(`SELECT * FROM "reservations" WHERE "reservation_id" = $1`, hold.reservationId)).toMatchObject({
      status: 'ALLOCATED',
      assigned_copy_id: hold.assignedCopyId,
    });
  });
});
