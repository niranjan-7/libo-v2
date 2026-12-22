/** Signed-in devices, two-step sign-in, and a person's rights over their own data. */
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { totpCode, totpStep } from '../src/common/auth/totp';
import { USER_COLUMNS } from '../src/modules/account/personal-data';
import { BackgroundJobsService } from '../src/modules/jobs/background-jobs.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

const PASSWORD = 'Password123!';

describe('Accounts over HTTP', () => {
  let fx: HttpFixture;
  let control: DataSource;
  let db: DataSource;

  const call = (token: string, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => {
    const req = fx.api()[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  const lib = (path: string, library = fx.lib1) => fx.libPath(fx.orgId, library, path).replace('/api/v1', '');
  const logIn = (email: string, device = 'Chrome Windows') =>
    fx.api().post('/api/v1/auth/login').set('User-Agent', device).send({ email, password: PASSWORD });
  const codeAt = (secret: string, offset = 0) => totpCode(secret, totpStep() + offset);
  /** Lets the same code be used again, instead of waiting half a minute. */
  const allowReuse = (user: TestUser) => control.query(`UPDATE "user_two_factor" SET "last_used_step" = 0 WHERE "user_id" = $1`, [user.userId]);
  const turnOn = async (user: TestUser) => {
    const { body } = await call(user.token, 'post', '/auth/two-factor/setup', { password: PASSWORD }).expect(200);
    const { body: codes } = await call(user.token, 'post', '/auth/two-factor/enable', { code: codeAt(body.secret) }).expect(200);
    await allowReuse(user);
    return { secret: body.secret as string, recoveryCodes: codes.recoveryCodes as string[] };
  };

  beforeAll(async () => {
    fx = await createHttpFixture('account');
    control = fx.app.get(DataSource);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    await fx.seedDemo(fx.lib1);
  }, 60_000);
  afterAll(async () => {
    delete process.env.STAFF_TWO_FACTOR_REQUIRED;
    await fx?.teardown();
  });

  describe('signed-in devices', () => {
    it('lists them, and signs out one, the others, or this one', async () => {
      const user = await fx.register('devices');
      const phone = (await logIn(user.email, 'Safari iPhone').expect(200)).body.token;
      const laptop = (await logIn(user.email, 'Firefox Linux').expect(200)).body.token;
      const { body } = await call(phone, 'get', '/auth/security').expect(200);
      expect(body).toMatchObject({ twoFactorEnabled: false, twoFactorRequired: false, sessions: [{ device: 'Safari on iPhone', current: true }, {}, {}] });

      const other = body.sessions.find((s: any) => s.device === 'Firefox on Linux').sessionId;
      const stranger = await fx.register('stranger');
      await call(stranger.token, 'delete', `/auth/sessions/${other}`).expect(404);
      await call(phone, 'delete', `/auth/sessions/${other}`).expect(204);
      await call(laptop, 'get', '/auth/me').expect(401);

      expect((await call(phone, 'post', '/auth/sessions/end-others').expect(200)).body).toEqual({ signedOut: 1 });
      await call(user.token, 'get', '/auth/me').expect(401);
      // The token `me` hands back is the same session, not a new one.
      const again = (await call(phone, 'get', '/auth/me').expect(200)).body.token;
      await call(phone, 'post', '/auth/logout').expect(200);
      await call(phone, 'get', '/auth/me').expect(401);
      await call(again, 'get', '/auth/me').expect(401);
      await call(stranger.token, 'get', '/auth/me').expect(200);
    });

    it('ends with the account being suspended, or the session running out', async () => {
      const user = await fx.register('ending');
      await control.query(`UPDATE "users" SET "status" = 'SUSPENDED' WHERE "user_id" = $1`, [user.userId]);
      await call(user.token, 'get', '/auth/me').expect(401);
      await control.query(`UPDATE "users" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [user.userId]);
      await call(user.token, 'get', '/auth/me').expect(200);
      await control.query(`UPDATE "user_sessions" SET "expires_at" = NOW() WHERE "user_id" = $1`, [user.userId]);
      await call(user.token, 'get', '/auth/me').expect(401);
    });
  });

  describe('two-step sign-in', () => {
    it('asks for a code after the password, and signs out devices that got in without one', async () => {
      const user = await fx.register('twostep');
      const elsewhere = (await logIn(user.email).expect(200)).body.token;
      await call(user.token, 'post', '/auth/two-factor/setup', { password: 'wrong' }).expect(403);
      const { body: first } = await call(user.token, 'post', '/auth/two-factor/setup', { password: PASSWORD }).expect(200);
      expect(first.uri).toContain(`secret=${first.secret}`);
      expect((await logIn(user.email).expect(200)).body.token).toBeDefined(); // not on until a code is given
      await call(user.token, 'post', '/auth/two-factor/enable', { code: '000000' }).expect(403);
      const { secret, recoveryCodes } = await turnOn(user);
      expect(secret).not.toBe(first.secret);
      expect(recoveryCodes).toHaveLength(10);
      await call(elsewhere, 'get', '/auth/me').expect(401);
      await call(user.token, 'get', '/auth/me').expect(200);
      await call(user.token, 'post', '/auth/two-factor/setup', { password: PASSWORD }).expect(409);
      const [stored] = await control.query(`SELECT * FROM "user_two_factor" WHERE "user_id" = $1`, [user.userId]);
      expect(JSON.stringify(stored)).not.toContain(secret);
      expect(JSON.stringify(stored)).not.toContain(recoveryCodes[0]);

      const login = await logIn(user.email).expect(200);
      expect(Object.keys(login.body)).toEqual(['challenge']);
      expect(login.headers['set-cookie']).toBeUndefined();
      const { challenge } = login.body;
      await call(challenge, 'get', '/auth/me').expect(401);
      const answer = (code: string, c = challenge) => fx.api().post('/api/v1/auth/login/code').send({ challenge: c, code });
      await answer(codeAt(secret), user.token).expect(401);
      const signedIn = await answer(codeAt(secret)).expect(200);
      expect(signedIn.headers['set-cookie'][0]).toContain('HttpOnly');
      await call(signedIn.body.token, 'get', '/auth/me').expect(200);
      await answer(codeAt(secret)).expect(403); // each code works once
      await answer(recoveryCodes[3].toLowerCase()).expect(200);
      await answer(recoveryCodes[3]).expect(403);
      expect((await call(user.token, 'get', '/auth/security').expect(200)).body).toMatchObject({ twoFactorEnabled: true, recoveryCodesLeft: 9 });
    });

    it('locks after five wrong codes, then renews recovery codes and turns off', async () => {
      const user = await fx.register('locking');
      const { secret, recoveryCodes } = await turnOn(user);
      const renew = (code: string) => call(user.token, 'post', '/auth/two-factor/recovery-codes', { code });
      for (let i = 0; i < 5; i++) await renew('123').expect(403);
      await renew(codeAt(secret)).expect(429);
      await renew(recoveryCodes[0]).expect(429);
      await control.query(`UPDATE "user_two_factor" SET "locked_until" = NOW() WHERE "user_id" = $1`, [user.userId]);
      const { body } = await renew(codeAt(secret)).expect(200);
      expect(body.recoveryCodes).not.toContain(recoveryCodes[0]);

      const off = (password: string, code: string) => call(user.token, 'post', '/auth/two-factor/disable', { password, code });
      await off('wrong', body.recoveryCodes[0]).expect(403);
      await off(PASSWORD, recoveryCodes[0]).expect(403);
      await off(PASSWORD, body.recoveryCodes[0]).expect(204);
      expect((await logIn(user.email).expect(200)).body.token).toBeDefined();
    });

    it('is demanded of owners and admins everywhere, and of nobody else', async () => {
      const config = fx.app.get(ConfigService);
      expect(config.get('STAFF_TWO_FACTOR_REQUIRED')).toBeUndefined();
      process.env.STAFF_TWO_FACTOR_REQUIRED = 'true';
      try {
        for (const path of ['/organizations', '/libraries/me', lib('/access-requests'), lib('/catalog')]) {
          const { body } = await call(fx.admin.token, 'get', path).expect(403);
          expect(body.code).toBe('TWO_FACTOR_REQUIRED');
        }
        await call(fx.librarian.token, 'get', lib('/catalog')).expect(200);
        await call(fx.readerA.token, 'get', lib('/catalog')).expect(200);
        expect((await call(fx.admin.token, 'get', '/auth/me').expect(200)).body.mustSetUpTwoFactor).toBe(true);
        await turnOn(fx.admin);
        expect((await call(fx.admin.token, 'get', '/auth/me').expect(200)).body.mustSetUpTwoFactor).toBe(false);
        await call(fx.admin.token, 'get', lib('/access-requests')).expect(200);
        expect((await call(fx.admin.token, 'get', '/auth/security').expect(200)).body.twoFactorRequired).toBe(true);
      } finally {
        delete process.env.STAFF_TWO_FACTOR_REQUIRED;
      }
    });
  });

  describe('personal data', () => {
    const anyCopy = async (skip = 0) =>
      (await db.query(`SELECT "copy_id", "barcode", "edition_id" FROM "book_copies" WHERE "library_id" = $1 AND "status" = 'AVAILABLE' ORDER BY "barcode" OFFSET $2 LIMIT 1`, [fx.lib1, skip]))[0];

    it('knows every column that can hold a user id', async () => {
      const rows = await db.query(
        `SELECT "table_name" || '.' || "column_name" AS "name" FROM information_schema.columns
         WHERE "table_schema" = 'public' AND "column_name" LIKE '%user_id%' ORDER BY 1`,
      );
      expect(rows.map((r: any) => r.name)).toEqual(Object.keys(USER_COLUMNS).sort());
    });

    it('can be downloaded by its owner, and holds nobody else\'s', async () => {
      const reader = fx.readerB;
      const copy = await anyCopy();
      await call(fx.owner.token, 'post', lib('/circulation/checkout'), { barcode: copy.barcode, readerUserId: reader.userId }).expect(201);
      await call(fx.owner.token, 'post', lib('/circulation/return'), { barcode: copy.barcode }).expect((r) => expect([200, 201]).toContain(r.status));
      await call(fx.readerA.token, 'post', lib('/suggestions'), { title: 'Private Reason', reason: 'Only about reader A' }).expect(201);
      const { body: list } = await call(reader.token, 'get', lib('/suggestions')).expect(200);
      await call(reader.token, 'post', lib(`/suggestions/${list[0].suggestionId}/vote`)).expect((r) => expect([200, 201]).toContain(r.status));

      const json = await call(reader.token, 'get', '/account/export').expect(200);
      expect(json.headers['content-disposition']).toMatch(/my-library-data-\d{4}-\d\d-\d\d\.json/);
      const { account, devices, organizations } = JSON.parse(json.text);
      expect(account).toMatchObject({ email: reader.email, twoStepSignIn: false });
      expect(devices).toHaveLength(1);
      expect(organizations).toHaveLength(1);
      expect(organizations[0].data.Loans).toMatchObject([{ library: 'Branch One', barcode: copy.barcode, status: 'RETURNED' }]);
      expect(organizations[0].data['Book suggestions']).toMatchObject([{ title: 'Private Reason', suggestedByYou: false, reason: null }]);
      for (const secret of [fx.readerA.email, 'Only about reader A', 'password', 'hash']) expect(json.text).not.toContain(secret);

      const csv = await call(reader.token, 'get', '/account/export?format=csv').expect(200);
      expect(csv.text).toContain('Organization,Section,Record,Detail,Value');
      expect(csv.text).toContain(`Loans,1,barcode,${copy.barcode}`);
      await fx.api().get('/api/v1/account/export').expect(401);
    });

    it('is deleted only once everything is settled, and then all of it', async () => {
      const reader = fx.readerA;
      const token = reader.token;
      const lent = await anyCopy();
      const { body: loan } = await call(fx.owner.token, 'post', lib('/circulation/checkout'), { barcode: lent.barcode, readerUserId: reader.userId }).expect(201);
      // A hold that has a copy set aside, with readerB next in line
      const [single] = await db.query(
        `SELECT "edition_id" FROM "book_copies" WHERE "library_id" = $1 GROUP BY "edition_id"
         HAVING COUNT(*) = 1 AND bool_and("status" = 'AVAILABLE') LIMIT 1`, [fx.lib1]);
      const { body: hold } = await call(token, 'post', lib('/circulation/reservations'), { editionId: single.edition_id }).expect(201);
      expect(hold.status).toBe('ALLOCATED');
      const { body: next } = await call(fx.readerB.token, 'post', lib('/circulation/reservations'), { editionId: single.edition_id }).expect(201);
      const { body: fine } = await call(fx.owner.token, 'post', lib('/fines'), { readerUserId: reader.userId, fineType: 'MANUAL_CHARGE', amount: 40 }).expect(201);
      const [{ book_id: bookId }] = await db.query(`SELECT "book_id" FROM "books" LIMIT 1`);
      await call(token, 'post', `/organizations/${fx.orgId}/community/reviews`, { bookId, libraryId: fx.lib1, rating: 4, title: 'Good', body: 'I liked it a lot.' });
      await db.query(`INSERT INTO "wishlist_items" ("library_id", "user_id", "book_id") VALUES ($1, $2, $3)`, [fx.lib1, reader.userId, bookId]);
      await db.query(
        `INSERT INTO "report_schedules" ("library_id", "kind", "frequency", "recipient_user_ids", "next_run_on", "created_by_user_id")
         VALUES ($1, 'loans', 'WEEKLY', ARRAY[$2, $3]::uuid[], CURRENT_DATE, $3)`, [fx.lib1, reader.userId, fx.owner.userId]);

      const remove = (password = PASSWORD) => call(token, 'post', '/account/delete', { password });
      const { body: check } = await call(token, 'get', '/account/deletion').expect(200);
      expect(check.blockers).toEqual([`Org acc-org-${check.blockers[0].match(/acc-org-(\w+)/)[1]}: 1 book still to return.`, expect.stringContaining('40.00 in fines')]);
      expect(check.warnings).toEqual([expect.stringContaining('1 hold will be cancelled')]);
      await remove('wrong').expect(403);
      await remove().expect(409);
      expect((await call(fx.owner.token, 'get', '/account/deletion').expect(200)).body.blockers[0]).toContain('You own');

      await call(fx.owner.token, 'post', lib('/circulation/return'), { barcode: lent.barcode }).expect((r) => expect([200, 201]).toContain(r.status));
      await db.query(`UPDATE "fines" SET "outstanding_amount" = 0, "status" = 'PAID' WHERE "reader_user_id" = $1`, [reader.userId]);
      await remove().expect(204);

      await call(token, 'get', '/auth/me').expect(401);
      await logIn(reader.email).expect(401);
      for (const [column, fate] of Object.entries(USER_COLUMNS)) {
        if (fate !== 'removed') continue;
        const [table, name] = column.split('.');
        const match = name.endsWith('_ids') ? `$1 = ANY("${name}")` : `"${name}" = $1`;
        const [{ n }] = await db.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE ${match}`, [reader.userId]);
        expect(`${column}: ${n}`).toBe(`${column}: 0`);
      }
      // Nothing anywhere still names them.
      const tables = await db.query(`SELECT "table_name" AS t FROM information_schema.tables WHERE "table_schema" = 'public' AND "table_type" = 'BASE TABLE'`);
      for (const { t } of tables) {
        const [{ n }] = await db.query(`SELECT COUNT(*)::int AS n FROM "${t}" x WHERE x::text ILIKE '%' || $1 || '%' OR x::text ILIKE $2`, [reader.email, '%readera %']);
        expect(`${t}: ${n}`).toBe(`${t}: 0`);
      }
      for (const t of ['users', 'org_invitations', 'control_plane_audit_logs']) {
        const [{ n }] = await control.query(`SELECT COUNT(*)::int AS n FROM "${t}" x WHERE x::text ILIKE '%' || $1 || '%'`, [reader.email]);
        expect(`${t}: ${n}`).toBe(`${t}: 0`);
      }
      // The library's own records are still whole.
      expect((await db.query(`SELECT "status", "reader_user_id" FROM "loans" WHERE "loan_id" = $1`, [loan.loanId]))[0]).toEqual({ status: 'RETURNED', reader_user_id: null });
      expect((await db.query(`SELECT "amount"::float AS "amount" FROM "fines" WHERE "fine_id" = $1`, [fine.fineId]))[0]).toEqual({ amount: 40 });
      expect((await db.query(`SELECT "status" FROM "reservations" WHERE "reservation_id" = $1`, [next.reservationId]))[0].status).toBe('ALLOCATED');
      expect((await db.query(`SELECT cardinality("recipient_user_ids") AS n FROM "report_schedules"`))[0].n).toBe(1);
      await call(fx.owner.token, 'get', lib('/fines')).expect(200);

      // The address is free again, for a new and empty account.
      const fresh = await fx.api().post('/api/v1/auth/register').send({ email: reader.email, password: PASSWORD, displayName: 'Someone' }).expect(201);
      expect(fresh.body.user.userId).not.toBe(reader.userId);
      expect(JSON.parse((await call(fresh.body.token, 'get', '/account/export').expect(200)).text).organizations).toEqual([]);
      await control.query(`DELETE FROM "users" WHERE "user_id" = $1`, [fresh.body.user.userId]);
    });

    it('needs the code as well with two-step sign-in on, and covers someone who only asked to join', async () => {
      const user = await fx.register('applicant');
      await call(user.token, 'post', `/libraries/${fx.lib1}/access-requests`, { notes: 'Please' }).expect(201);
      const { recoveryCodes } = await turnOn(user);
      const remove = (code?: string) => call(user.token, 'post', '/account/delete', { password: PASSWORD, code });
      await remove().expect(403);
      await remove(recoveryCodes[0]).expect(204);
      const count = async (sql: string, value: string) => (await db.query(`SELECT COUNT(*)::int AS n FROM ${sql}`, [value]))[0].n;
      expect(await count(`"reader_access_requests" WHERE "user_id" = $1`, user.userId)).toBe(0);
      expect(await count(`"notifications" WHERE "payload"->>'applicantEmail' = $1`, user.email)).toBe(0);
    });

    it("isn't held up by another organization's broken database", async () => {
      const tenants = fx.app.get(TenantConnectionService);
      const connect = tenants.getTenantConnection.bind(tenants);
      const broken = jest.spyOn(tenants, 'getTenantConnection').mockImplementation(async (id) => {
        if (id === fx.otherOrgId) throw new Error('database does not exist');
        return connect(id);
      });
      await call(fx.readerB.token, 'get', '/account/export').expect(200);
      // But someone who belongs there is told, instead of getting half of their data.
      await call(fx.otherOwner.token, 'get', '/account/export').expect(500);
      broken.mockRestore();
    });

    it('forgets who borrowed a book after as many years as the library chose', async () => {
      const jobs = fx.app.get(BackgroundJobsService);
      const copy = await anyCopy(3);
      const { body: loan } = await call(fx.owner.token, 'post', lib('/circulation/checkout'), { barcode: copy.barcode, readerUserId: fx.readerB.userId }).expect(201);
      await db.query(
        `UPDATE "loans" SET "status" = 'RETURNED', "returned_at" = NOW() - INTERVAL '30 months', "in_reader_history" = FALSE WHERE "loan_id" = $1`, [loan.loanId]);
      const policy = (body: object) => call(fx.owner.token, 'put', lib('/circulation/policy'), body);
      const borrower = async () => (await db.query(`SELECT "reader_user_id" FROM "loans" WHERE "loan_id" = $1`, [loan.loanId]))[0].reader_user_id;
      await policy({ loanHistoryYears: 0 }).expect(400);
      expect((await policy({ loanHistoryYears: 3 }).expect(200)).body.loanHistoryYears).toBe(3);
      await jobs.runLoanPrivacySweep(fx.orgId, fx.lib1);
      expect(await borrower()).toBe(fx.readerB.userId);
      await policy({ loanHistoryYears: 2 }).expect(200);
      await jobs.runLoanPrivacySweep(fx.orgId, fx.lib1);
      expect(await borrower()).toBeNull();
    });
  });
});
