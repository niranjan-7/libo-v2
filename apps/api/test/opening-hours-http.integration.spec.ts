/**
 * Opening hours over HTTP: who may change them, and that due dates, renewals
 * and overdue fines skip closed days.
 */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_DAY = Array(7).fill({ opensAt: '09:00', closesAt: '18:00' });
/** The India-local calendar day, `days` from now. */
const localDay = (days: number, from = Date.now()) =>
  new Date(from + days * DAY_MS + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const closed = (date: string, name = 'Holiday') => ({ name, startDate: date, endDate: date, yearly: false });

describe('Opening hours over HTTP', () => {
  let fx: HttpFixture;
  let tenantDs: DataSource;
  let hoursPath: string;

  const put = (user: TestUser, closures: object[], weekly: unknown[] = EVERY_DAY) =>
    fx.api().put(hoursPath).set(fx.auth(user)).send({ weekly, closures });
  const checkout = async (reader: TestUser) => {
    const { api, auth, libPath, orgId, lib1, owner } = fx;
    const inv = await api().get(libPath(orgId, lib1, '/inventory')).query({ status: 'AVAILABLE' }).set(auth(owner)).expect(200);
    const res = await api()
      .post(libPath(orgId, lib1, '/circulation/checkout'))
      .set(auth(owner))
      .send({ barcode: inv.body.items[0].barcode, readerUserId: reader.userId })
      .expect(201);
    return res.body as { loanId: string; dueAt: string };
  };
  const dueOf = async (loanId: string) =>
    new Date((await tenantDs.query(`SELECT "due_at" FROM "loans" WHERE "loan_id" = $1`, [loanId]))[0].due_at).getTime();

  beforeAll(async () => {
    fx = await createHttpFixture('hours');
    hoursPath = fx.libPath(fx.orgId, fx.lib1, '/opening-hours');
    await fx.seedDemo(fx.lib1);
    tenantDs = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
  }, 180000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  it('starts unset, and members can read it but outsiders cannot', async () => {
    const res = await fx.api().get(hoursPath).set(fx.auth(fx.readerA)).expect(200);
    expect(res.body).toEqual({ configured: false, timezone: 'Asia/Kolkata', weekly: [], closures: [], nextDays: [] });
    await fx.api().get(hoursPath).set(fx.auth(fx.otherOwner)).expect(403);
  });

  it('lets only owners and admins change it', async () => {
    await put(fx.readerA, []).expect(403);
    await put(fx.librarian, []).expect(403);
    await put(fx.otherOwner, []).expect(403);
    await put(fx.admin, [], Array(7).fill(null)).expect(400);

    const res = await put(fx.admin, [closed(localDay(1), 'Founders Day')]).expect(200);
    expect(res.body).toMatchObject({ configured: true, movedLoans: 0 });
    expect(res.body.nextDays).toHaveLength(7);
    expect(res.body.nextDays[1]).toEqual({ date: localDay(1), hours: null, closedFor: 'Founders Day' });
  });

  it('moves the due dates of open loans, new loans and renewals off a closed day', async () => {
    const before = await checkout(fx.readerA);
    const due = new Date(before.dueAt).getTime();
    const holiday = localDay(0, due);

    const res = await put(fx.owner, [closed(holiday)]).expect(200);
    expect(res.body.movedLoans).toBe(1);
    expect(await dueOf(before.loanId)).toBe(due + DAY_MS);

    const after = await checkout(fx.readerA);
    expect(localDay(0, new Date(after.dueAt).getTime())).toBe(localDay(1, due));

    // Renewed tomorrow's loan today: a full loan period from now lands on the same holiday.
    await tenantDs.query(`UPDATE "loans" SET "due_at" = NOW() + INTERVAL '1 day' WHERE "loan_id" = $1`, [before.loanId]);
    await fx
      .api()
      .post(fx.libPath(fx.orgId, fx.lib1, `/circulation/loans/${before.loanId}/extend`))
      .set(fx.auth(fx.owner))
      .expect((r) => expect([200, 201]).toContain(r.status));
    expect(localDay(0, await dueOf(before.loanId))).toBe(localDay(1, due));
  });

  it('charges no overdue fine for closed days', async () => {
    const { loanId } = await checkout(fx.readerB);
    await tenantDs.query(`UPDATE "loans" SET "due_at" = NOW() - INTERVAL '3 days 1 second' WHERE "loan_id" = $1`, [loanId]);
    await put(fx.owner, [closed(localDay(-1), 'Flood')]).expect(200);

    const sweep = () =>
      fx.api().post(fx.libPath(fx.orgId, fx.lib1, '/fines/generate-overdue')).set(fx.auth(fx.owner)).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await sweep()).body.finesGeneratedCount).toBe(2);
    expect((await sweep()).body.finesGeneratedCount).toBe(0);
  });

  it('covers a loan due earlier on the day of an emergency closure', async () => {
    const { loanId } = await checkout(fx.readerB);
    const [{ due_at }] = await tenantDs.query(
      `UPDATE "loans" SET "due_at" = NOW() - INTERVAL '1 second', "status" = 'OVERDUE' WHERE "loan_id" = $1 RETURNING "due_at"`,
      [loanId],
    ).then((r) => (Array.isArray(r[0]) ? r[0] : r));
    await put(fx.owner, [closed(localDay(0), 'Power cut')]).expect(200);
    const [loan] = await tenantDs.query(`SELECT "status" FROM "loans" WHERE "loan_id" = $1`, [loanId]);
    expect(loan.status).toBe('ACTIVE');
    expect(await dueOf(loanId)).toBe(new Date(due_at).getTime() + DAY_MS);
  });
});
