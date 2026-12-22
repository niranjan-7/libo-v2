/** Phase 6 over HTTP: the daily summary and a reader's timeline. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { JobsSchedulerService } from '../src/modules/jobs/jobs-scheduler.service';
import { PlansService } from '../src/modules/plans/plans.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

describe('Desk and admin essentials over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let copies: { barcode: string; editionId: string }[];

  const send = (user: TestUser, method: 'get' | 'post' | 'patch' | 'put' | 'delete', p: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, p)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const checkout = async (barcode: string, reader = fx.readerA) =>
    (await send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: reader.userId }).expect(201)).body
      .loanId as string;

  beforeAll(async () => {
    fx = await createHttpFixture('dadm');
    await fx.seedDemo(fx.lib1);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    copies = await db.query(
      `SELECT MIN("barcode") AS "barcode", "edition_id" AS "editionId" FROM "book_copies"
       WHERE "library_id" = $1 AND "status" = 'AVAILABLE' GROUP BY "edition_id" ORDER BY 1`,
      [fx.lib1],
    );
  });
  afterAll(() => fx.teardown());

  describe('the daily summary', () => {
    it('counts by the library calendar, and links up with the desk lists', async () => {
      const [late, today, later] = [await checkout(copies[0].barcode), await checkout(copies[1].barcode), await checkout(copies[2].barcode)];
      const due = (id: string, sql: string) => db.query(`UPDATE "loans" SET "due_at" = ${sql} WHERE "loan_id" = $1`, [id]);
      const midnight = `((NOW() AT TIME ZONE l."timezone")::date::timestamp AT TIME ZONE l."timezone")`;
      const dueAt = (id: string, offset: string) =>
        db.query(
          `UPDATE "loans" n SET "due_at" = ${midnight} + INTERVAL '${offset}' FROM "libraries" l
           WHERE l."library_id" = n."library_id" AND n."loan_id" = $1`,
          [id],
        );
      await due(late, `NOW() - INTERVAL '3 days'`);
      await dueAt(today, '23 hours 59 minutes');
      await dueAt(later, '24 hours 1 minute');

      const { body } = await send(fx.librarian, 'get', '/desk/today').expect(200);
      expect(body.dueToday).toMatchObject({ count: 1, items: [{ id: today }] });
      expect(body.overdue).toMatchObject({ count: 1, items: [{ id: late }] });
      expect(body.overdue.items[0].readerName).toContain('readera');
      expect(body.readyForPickup).toEqual({ count: 0, items: [] });
      expect(body.newMembers.count).toBe(0);
      const list = await send(fx.librarian, 'get', '/circulation/loans?dueToday=true').expect(200);
      expect(list.body.items.map((l: any) => l.loanId)).toEqual([today]);
      await send(fx.readerA, 'get', '/desk/today').expect(403);
    });
  });

  describe("a reader's timeline", () => {
    it('puts loans, returns, holds, fines, payments and notes in one order', async () => {
      const reader = fx.readerB;
      const { barcode, editionId } = copies[3];
      const loanId = await checkout(barcode, reader);
      await send(fx.librarian, 'post', '/circulation/return', { barcode }).expect(201);
      const hold = (await send(reader, 'post', '/circulation/reservations', { editionId }).expect(201)).body;
      await db.query(
        `INSERT INTO "fines" ("library_id", "reader_user_id", "loan_id", "fine_type", "amount", "outstanding_amount")
         VALUES ($1, $2, $3, 'DAMAGE_FEE', 50, 50)`,
        [fx.lib1, reader.userId, loanId],
      );
      await send(reader, 'post', '/wallets/me/top-up', { amount: 100 }).expect((r) => expect([200, 201]).toContain(r.status));
      const note = (await send(fx.librarian, 'post', `/readers/${reader.userId}/notes`, { body: ' Prefers large print ' }).expect(201)).body;

      const { body } = await send(fx.librarian, 'get', `/readers/${reader.userId}/timeline`).expect(200);
      expect(body.items.map((i: any) => i.kind)).toEqual(['NOTE', 'PAYMENT', 'FINE', 'HOLD_PLACED', 'RETURNED', 'BORROWED']);
      expect(body.items[0]).toMatchObject({ id: note.noteId, text: 'Prefers large print', canDelete: true });
      expect(body.items[1].amount).toBe(100);
      expect(body.items[2]).toMatchObject({ amount: 50, detail: 'DAMAGE_FEE' });
      expect(body.items[3].id).toBe(hold.reservationId);
      expect(body.hasMore).toBe(false);
    });

    it('is for staff of that library, and notes go only by their author or an admin', async () => {
      const at = `/readers/${fx.readerB.userId}`;
      await send(fx.readerB, 'get', `${at}/timeline`).expect(403);
      await send(fx.readerB, 'post', `${at}/notes`, { body: 'hi' }).expect(403);
      await send(fx.librarian, 'get', `/readers/${fx.otherOwner.userId}/timeline`).expect(404);
      await send(fx.librarian, 'post', `${at}/notes`, { body: '   ' }).expect(400);
      const { noteId } = (await send(fx.owner, 'post', `${at}/notes`, { body: 'From the owner' }).expect(201)).body;
      const seen = (await send(fx.librarian, 'get', `${at}/timeline`)).body.items.find((i: any) => i.id === noteId);
      expect(seen.canDelete).toBe(false);
      await send(fx.librarian, 'delete', `/reader-notes/${noteId}`).expect(403);
      await send(fx.admin, 'delete', `/reader-notes/${noteId}`).expect(204);
      await send(fx.admin, 'delete', `/reader-notes/${noteId}`).expect(404);
    });
  });

  describe('the condition log', () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
    const photo = (user: TestUser, copyId: string, entryId: string, image = PNG, type = 'image/png') =>
      send(user, 'put', `/copies/${copyId}/history/${entryId}/photo`).set('Content-Type', type).send(image);
    const copyOf = async (barcode: string) => (await db.query(`SELECT * FROM "book_copies" WHERE "barcode" = $1`, [barcode]))[0];
    const out = async (barcode: string, more: object = {}) =>
      (await send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: fx.readerB.userId, ...more }).expect(201)).body;
    const back = async (barcode: string, more: object = {}) =>
      (await send(fx.librarian, 'post', '/circulation/return', { barcode, ...more }).expect(201)).body;
    const history = async (copyId: string) => (await send(fx.librarian, 'get', `/copies/${copyId}/history`).expect(200)).body;

    beforeEach(async () => {
      const { copy_id: id } = await copyOf(copies[3].barcode);
      await db.query(`DELETE FROM "copy_history" WHERE "copy_id" = $1`, [id]);
      await db.query(`UPDATE "loans" SET "status" = 'RETURNED', "returned_at" = NOW() WHERE "copy_id" = $1 AND "returned_at" IS NULL`, [id]);
      await db.query(`UPDATE "book_copies" SET "status" = 'AVAILABLE', "condition" = 'GOOD' WHERE "copy_id" = $1`, [id]);
    });

    it('keeps the condition, a note and a photo from checkout and return', async () => {
      const { barcode } = copies[3];
      const { copy_id: copyId, condition } = await copyOf(barcode);
      const loan = await out(barcode, { recordCondition: true, conditionNote: 'Corner bent' });
      expect((await copyOf(barcode)).condition).toBe(condition);
      await photo(fx.owner, copyId, loan.conditionEntryId).expect(404); // not theirs
      await photo(fx.readerB, copyId, loan.conditionEntryId).expect(403);
      await photo(fx.librarian, copyId, loan.conditionEntryId, Buffer.from('<svg/>'), 'image/png').expect(400);
      await photo(fx.librarian, copyId, loan.conditionEntryId, Buffer.concat([PNG, Buffer.alloc(600_000)])).expect(413);
      await photo(fx.librarian, copyId, loan.conditionEntryId).expect(204);
      await photo(fx.librarian, copyId, loan.conditionEntryId).expect(409);
      const seen = await send(fx.owner, 'get', `/copies/${copyId}/history/${loan.conditionEntryId}/photo`).expect(200);
      expect(seen.headers['content-type']).toBe('image/png');
      expect(seen.body.equals(PNG)).toBe(true);
      await send(fx.readerB, 'get', `/copies/${copyId}/history/${loan.conditionEntryId}/photo`).expect(403);

      const returned = await back(barcode);
      expect(returned).toMatchObject({ conditionEntryId: null, damageFee: null });
      expect(await history(copyId)).toMatchObject([{ kind: 'CONDITION', note: 'Corner bent', hasPhoto: true }]);
      expect((await send(fx.librarian, 'get', '/condition-alerts')).body).toEqual([]);
    });

    it('offers the damage fee once, only for a book that came back worse', async () => {
      const { barcode } = copies[3];
      const { copy_id: copyId } = await copyOf(barcode);
      const fee = (loanId: string, user = fx.librarian) => send(user, 'post', `/fines/damage/${loanId}`);
      const fine = await out(barcode);
      await fee(fine.loanId).expect(400); // still out
      await back(barcode);
      await fee(fine.loanId).expect(400); // came back as it was

      const loan = await out(barcode, { recordCondition: true });
      expect(await back(barcode, { condition: 'DAMAGED', conditionNote: 'Wet' })).toMatchObject({ damageFee: 100 });
      await fee(loan.loanId, fx.readerB).expect(403);
      const charged = (await fee(loan.loanId).expect(201)).body;
      expect(charged).toMatchObject({ amount: 100, fineType: 'DAMAGE_FEE', readerUserId: fx.readerB.userId });
      await fee(loan.loanId).expect(409);

      const undo = () => send(fx.librarian, 'post', `/circulation/loans/${loan.loanId}/undo-return`);
      await undo().expect(409);
      await send(fx.owner, 'post', `/fines/${charged.fineId}/waive`, { reason: 'Mistake' }).expect(200);
      await undo().expect(200);
      expect((await copyOf(barcode)).condition).not.toBe('DAMAGED');
      expect(await history(copyId)).toHaveLength(1); // the record from checkout is still there
    });

    it('puts the condition back when a checkout is undone', async () => {
      const { barcode } = copies[3];
      const before = await copyOf(barcode);
      const loan = await out(barcode, { condition: 'MINOR_WEAR' });
      expect((await copyOf(barcode)).condition).toBe('MINOR_WEAR');
      await send(fx.librarian, 'post', `/circulation/loans/${loan.loanId}/undo-checkout`).expect(200);
      expect((await copyOf(barcode)).condition).toBe(before.condition);
      expect(await history(before.copy_id)).toEqual([]);
    });
  });

  describe('notices', () => {
    const day = (offset: number) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10); // India
    const body = (over: object = {}) => ({
      kind: 'GENERAL', title: 'Book sale', startsOn: day(0), endsOn: day(1), wholeOrganization: false, notify: false, ...over,
    });
    const seen = async (user = fx.readerA) => (await send(user, 'get', '/notices').expect(200)).body.map((n: any) => n.title);
    const told = async (title: string) =>
      (await db.query(`SELECT "user_id" FROM "notifications" WHERE "event_type" = 'NOTICE_POSTED' AND "title" = $1`, [title]))
        .map((n: any) => n.user_id as string);
    beforeEach(() => db.query(`DELETE FROM "notices"`));

    it('show from the first day to the last, closures first', async () => {
      await send(fx.librarian, 'post', '/notices', body()).expect(201);
      await send(fx.librarian, 'post', '/notices', body({ title: 'Closed', kind: 'CLOSURE', endsOn: day(0) })).expect(201);
      await send(fx.librarian, 'post', '/notices', body({ title: 'Tomorrow', startsOn: day(1) })).expect(201);
      await send(fx.librarian, 'post', '/notices', body({ title: 'Yesterday', startsOn: day(-2), endsOn: day(-1) })).expect(201);
      expect(await seen()).toEqual(['Closed', 'Book sale']);
      expect((await send(fx.librarian, 'get', '/notices/all').expect(200)).body).toHaveLength(4);
      await send(fx.readerA, 'get', '/notices/all').expect(403);
      await send(fx.readerA, 'post', '/notices', body()).expect(403);
      await send(fx.librarian, 'post', '/notices', body({ endsOn: day(-1) })).expect(400);
      await send(fx.librarian, 'post', '/notices', body({ startsOn: '2026-02-31', endsOn: '2026-03-01' })).expect(400);
    });

    it('reach each member once, on the first day', async () => {
      const { noticeId } = (await send(fx.librarian, 'post', '/notices', body({ title: 'Later', startsOn: day(1), notify: true })).expect(201)).body;
      expect(await told('Later')).toEqual([]);
      const now = (await send(fx.librarian, 'put', `/notices/${noticeId}`, body({ title: 'Now', notify: true })).expect(200)).body;
      expect(now.notifiedAt).not.toBeNull();
      const people = await told('Now');
      expect(people).toEqual(expect.arrayContaining([fx.readerA.userId, fx.readerB.userId, fx.librarian.userId]));
      expect(new Set(people).size).toBe(people.length);
      await send(fx.librarian, 'put', `/notices/${noticeId}`, body({ title: 'Changed', notify: true })).expect(200);
      await fx.app.get(JobsSchedulerService).sweepAllLibraries('NOTICE_SWEEP', [fx.orgId]);
      expect(await told('Changed')).toEqual([]);
    });

    it('for every branch are for owners and admins, and reach someone in two branches once', async () => {
      await send(fx.librarian, 'post', '/notices', body({ wholeOrganization: true })).expect(403);
      const wide = body({ title: 'Everywhere', wholeOrganization: true, notify: true });
      const { noticeId } = (await send(fx.admin, 'post', '/notices', wide).expect(201)).body;
      expect((await told('Everywhere')).filter((id: string) => id === fx.owner.userId)).toHaveLength(1);
      const other = await fx.api().get(fx.libPath(fx.orgId, fx.lib2, '/notices')).set(fx.auth(fx.owner)).expect(200);
      expect(other.body).toHaveLength(1);
      await send(fx.librarian, 'put', `/notices/${noticeId}`, body()).expect(403);
      await send(fx.librarian, 'delete', `/notices/${noticeId}`).expect(403);
      await send(fx.admin, 'delete', `/notices/${noticeId}`).expect(204);
      expect(await seen()).toEqual([]);
    });
  });

  describe('importing members', () => {
    const tag = Date.now().toString(36);
    const mail = (name: string) => `${name}-${tag}@access-test.local`;
    const importRows = async (rows: object[], user = fx.librarian) =>
      (await send(user, 'post', '/members/import', { rows, sendEmails: true }).expect(200)).body;
    const post = (path: string, body: object) => fx.api().post(`/api/v1${path}`).send(body);
    afterAll(() => fx.app.get(DataSource).query(`DELETE FROM "users" WHERE "email" LIKE $1`, [`%-${tag}@access-test.local`]));

    it('adds people who can borrow at once and sign in with their own link, once', async () => {
      const { results, emailing } = await importRows([{ name: 'Asha Rao', email: mail('Asha').toUpperCase(), cardNumber: 'lib-00123' }]);
      expect(emailing).toBe(false); // no mail server in tests
      expect(results).toMatchObject([{ row: 1, status: 'added', cardNumber: 'LIB-00123' }]);
      const [{ token }] = results;
      const card = (await send(fx.librarian, 'get', '/card/lookup/LIB-00123').expect(200)).body;
      expect(card).toMatchObject({ holderName: 'Asha Rao', role: 'READER', status: 'ACTIVE' });

      const signIn = (password: string) => post('/auth/login', { email: mail('asha'), password });
      await signIn('!').expect(401);
      await post('/auth/register', { email: mail('asha'), password: 'Password123!', displayName: 'Someone' }).expect(409);
      const waiting = (await send(fx.librarian, 'get', '/members/waiting').expect(200)).body;
      expect(waiting).toMatchObject([{ email: mail('asha'), cardNumber: 'LIB-00123' }]);

      const again = (await send(fx.librarian, 'post', `/members/${card.userId}/first-link`).expect(200)).body.token;
      await post('/first-sign-in/check', { token }).expect(409); // replaced by the newer link
      expect((await post('/first-sign-in/check', { token: again }).expect(200)).body).toEqual({ name: 'Asha Rao', email: mail('asha') });
      await post('/first-sign-in', { token: again, password: 'short' }).expect(400);
      await post('/first-sign-in', { token: again, password: 'Password123!' }).expect(200);
      await post('/first-sign-in', { token: again, password: 'Stolen12345!' }).expect(409);
      await signIn('Password123!').expect((r) => expect([200, 201]).toContain(r.status));
      expect((await send(fx.librarian, 'get', '/members/waiting')).body).toEqual([]);
      await send(fx.librarian, 'post', `/members/${card.userId}/first-link`).expect(404);
    });

    it('saves the good rows and says what is wrong with the others', async () => {
      const { results } = await importRows([
        { name: 'Ben', email: mail('ben'), cardNumber: 'LIB-00123' },
        { name: 'Cara', email: mail('cara') },
        { name: 'Cara again', email: mail('cara') },
        { name: 'Reader A', email: fx.readerA.email },
        { name: 'Bad card', email: mail('dan'), cardNumber: '?!' },
      ]);
      expect(results.map((r: any) => r.status)).toEqual(['error', 'added', 'error', 'already_member', 'error']);
      expect(results[0].message).toContain('already belongs');
      const cp = fx.app.get(DataSource);
      expect(await cp.query(`SELECT 1 FROM "users" WHERE "email" = ANY($1)`, [[mail('ben'), mail('dan')]])).toEqual([]);
    });

    it('only invites someone who has their own account elsewhere', async () => {
      const { results } = await importRows([{ name: 'Outsider', email: fx.otherOwner.email }]);
      expect(results[0].status).toBe('invited');
      await send(fx.otherOwner, 'get', '/card/me').expect(403);
      await post('/first-sign-in', { token: results[0].token, password: 'Password123!' }).expect(409); // can't take over an account
      await fx.api().post('/api/v1/invitations/accept').set(fx.auth(fx.otherOwner)).send({ token: results[0].token }).expect(200);
      await send(fx.otherOwner, 'get', '/card/me').expect(200);
    });

    it("never opens another organization's account", async () => {
      const [{ token }] = (await importRows([{ name: 'Farah', email: mail('farah') }])).results;
      const other = (path: string) => fx.api().post(`/api/v1/organizations/${fx.otherOrgId}${path}`).set(fx.auth(fx.otherOwner));
      const invited = await other('/invitations').send({ email: mail('farah'), proposedRole: 'MEMBER' }).expect(201);
      const stolen = invited.body.inviteToken ?? invited.body.token;
      expect(stolen).toBeTruthy();
      await post('/first-sign-in', { token: stolen, password: 'Password123!' }).expect(409);
      const { results } = (
        await other(`/libraries/${fx.otherLib}/members/import`).send({ rows: [{ name: 'Farah', email: mail('farah') }, { name: 'Farah Two', email: mail('farah2') }], sendEmails: false })
      ).body;
      expect(results.map((r: any) => [r.status, !!r.token])).toEqual([['error', false], ['added', true]]);
      await post('/first-sign-in', { token, password: 'Password123!' }).expect(200);
    });

    it('is for staff', async () => {
      await send(fx.readerA, 'post', '/members/import', { rows: [{ name: 'Xavier', email: mail('x') }], sendEmails: false }).expect(403);
      await send(fx.readerA, 'get', '/members/waiting').expect(403);
      await send(fx.readerA, 'post', `/members/${fx.readerB.userId}/first-link`).expect(403);
    });
  });

  describe('membership plans', () => {
    const plan = (over: object = {}) => ({ name: 'Student', maxLoans: 1, maxHolds: 1, loanDays: 7, fee: 40, validMonths: 1, ...over });
    const create = async (over: object = {}) => (await send(fx.admin, 'post', '/plans', plan(over)).expect(201)).body.planId as string;
    const mine = async (user: TestUser) => (await send(user, 'get', '/my-plan').expect(200)).body;
    const member = async (user: TestUser) =>
      (await db.query(`SELECT * FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [fx.lib1, user.userId]))[0];
    const endsIn = (user: TestUser, interval: string) =>
      db.query(`UPDATE "library_memberships" SET "plan_expires_at" = NOW() + $2::interval WHERE "user_id" = $1`, [user.userId, interval]);
    const lend = (reader: TestUser, barcode: string) =>
      send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: reader.userId });
    const DAY = 86_400_000;
    let reader: TestUser;

    beforeEach(async () => {
      reader = fx.readerB;
      await db.query(`UPDATE "library_memberships" SET "plan_id" = NULL, "plan_expires_at" = NULL`);
      await db.query(`DELETE FROM "membership_plans"`);
      await db.query(`UPDATE "loans" SET "status" = 'RETURNED', "returned_at" = NOW() WHERE "returned_at" IS NULL`);
      await db.query(`UPDATE "reservations" SET "status" = 'CANCELLED' WHERE "status" IN ('WAITLISTED', 'ALLOCATED', 'READY_FOR_PICKUP')`);
      await db.query(`UPDATE "book_copies" SET "status" = 'AVAILABLE'`);
      await db.query(`UPDATE "wallets" SET "balance_cache" = 100 WHERE "user_id" = $1`, [reader.userId]);
    });

    it('are set up by owners and admins, and a closed one stays with its members', async () => {
      await send(fx.librarian, 'post', '/plans', plan()).expect(403);
      await send(reader, 'get', '/plans').expect(403);
      await send(fx.admin, 'post', '/plans', plan({ loanDays: 0 })).expect(400);
      const id = await create();
      await send(fx.admin, 'post', '/plans', plan({ name: 'student' })).expect(409);
      await send(fx.librarian, 'put', `/members/${reader.userId}/plan`, { planId: id }).expect(200);
      await send(fx.admin, 'post', `/plans/${id}/open`, { open: false }).expect(204);
      expect(await mine(reader)).toMatchObject({ current: { name: 'Student' }, plans: [], canRenew: false });
      await send(reader, 'post', `/my-plan/${id}`).expect(400);
      expect((await send(fx.librarian, 'get', '/plans').expect(200)).body).toMatchObject([{ active: false, members: 1 }]);
      const unused = await create({ name: 'Unused' });
      await send(fx.admin, 'post', `/plans/${unused}/open`, { open: false }).expect(204);
      expect((await send(fx.librarian, 'get', '/plans')).body).toHaveLength(1);
    });

    it("take the fee from the reader's wallet once, and not at all when staff give one", async () => {
      const id = await create();
      const both = await Promise.all([send(reader, 'post', `/my-plan/${id}`), send(reader, 'post', `/my-plan/${id}`)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await mine(reader)).walletBalance).toBe(60);
      const first = new Date((await member(reader)).plan_expires_at).getTime();
      await endsIn(reader, '10 days');
      expect((await mine(reader)).canRenew).toBe(true);
      await send(reader, 'post', `/my-plan/${id}`).expect(200);
      expect((await mine(reader)).walletBalance).toBe(20);
      const renewed = new Date((await member(reader)).plan_expires_at).getTime();
      expect(renewed - first).toBeGreaterThan(8 * DAY); // the ten days left weren't lost
      await endsIn(reader, '1 day');
      const refused = await send(reader, 'post', `/my-plan/${id}`).expect(400);
      expect(refused.body.message).toContain('Top up first');
      await send(fx.librarian, 'put', `/members/${reader.userId}/plan`, { planId: id }).expect(200);
      expect((await mine(reader)).walletBalance).toBe(20);
      await send(reader, 'put', `/members/${reader.userId}/plan`, { planId: id }).expect(403);
    });

    it('set the limits and loan length at the desk, in renewals and for holds', async () => {
      const id = await create();
      await send(fx.librarian, 'put', `/members/${reader.userId}/plan`, { planId: id }).expect(200);
      const loan = (await lend(reader, copies[0].barcode).expect(201)).body;
      const days = (new Date(loan.dueAt).getTime() - Date.now()) / DAY;
      expect(days).toBeGreaterThan(6);
      expect(days).toBeLessThan(12); // 7, or a little later over closed days
      expect((await lend(reader, copies[1].barcode).expect(400)).body.message).toContain('limit (1)');
      await send(reader, 'post', '/circulation/reservations', { editionId: copies[1].editionId }).expect(201);
      await send(reader, 'post', '/circulation/reservations', { editionId: copies[2].editionId }).expect(400);
      await db.query(`UPDATE "loans" SET "due_at" = NOW() + INTERVAL '1 day' WHERE "loan_id" = $1`, [loan.loanId]);
      const { body } = await send(fx.librarian, 'get', `/circulation/loans?readerUserId=${reader.userId}&status=ACTIVE`).expect(200);
      const promised = body.items[0].renewal.dueAt;
      const renewed = (await send(reader, 'post', `/circulation/loans/${loan.loanId}/extend`)).body;
      expect(renewed.dueAt?.slice(0, 10)).toBe(promised.slice(0, 10));
    });

    it('stop new loans and holds once ended, until renewed', async () => {
      const id = await create({ fee: 0 });
      await send(reader, 'post', `/my-plan/${id}`).expect(200);
      await endsIn(reader, '-1 hour');
      expect((await lend(reader, copies[0].barcode).expect(400)).body.message).toContain('"Student" membership ended on');
      await send(reader, 'post', '/circulation/reservations', { editionId: copies[0].editionId }).expect(400);
      expect(await mine(reader)).toMatchObject({ current: { ended: true }, canRenew: true });
      await send(reader, 'post', `/my-plan/${id}`).expect(200);
      expect(new Date((await member(reader)).plan_expires_at).getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
      await lend(reader, copies[0].barcode).expect(201);
    });

    it('warn once, a week before the end', async () => {
      const id = await create();
      await send(fx.librarian, 'put', `/members/${reader.userId}/plan`, { planId: id }).expect(200);
      const noon = new Date();
      noon.setUTCHours(6, 30, 0, 0); // midday in India
      const plans = fx.app.get(PlansService);
      const warn = () => plans.sendEndingWarnings(fx.orgId, fx.lib1, noon);
      expect(await warn()).toEqual({ warningsSent: 0 });
      await db.query(`UPDATE "library_memberships" SET "plan_expires_at" = $2::timestamptz + INTERVAL '6 days' WHERE "user_id" = $1`, [reader.userId, noon.toISOString()]);
      expect(await warn()).toEqual({ warningsSent: 1 });
      expect(await warn()).toEqual({ warningsSent: 0 });
    });
  });

  describe('branding', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const put = (body: object, user = fx.admin) => send(user, 'put', '/branding', { displayName: null, accent: null, logo: null, ...body });
    afterAll(() => put({}).expect(200));

    it('is set by owners and admins and shown on cards', async () => {
      await put({}, fx.librarian).expect(403);
      await put({ displayName: ' Town Library ', accent: '#003366', logo: PNG }).expect(200);
      const seen = (await send(fx.readerA, 'get', '/branding').expect(200)).body;
      expect(seen).toEqual({ displayName: 'Town Library', accent: '#003366', logo: PNG });
      const card = (await send(fx.readerA, 'get', '/card/me').expect(200)).body;
      expect(card).toMatchObject({ libraryName: 'Town Library', branding: seen });
      await fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/branding')).expect(401);
    });

    it('takes only readable colours and real, small PNG logos', async () => {
      await put({ accent: '#ffee00' }).expect(400);
      await put({ accent: 'red;}body{display:none' }).expect(400);
      await put({ logo: 'data:image/svg+xml;base64,PHN2Zz4=' }).expect(400);
      await put({ logo: `data:image/png;base64,${Buffer.from('<script>').toString('base64')}` }).expect(400);
      await put({ logo: `data:image/png;base64,${'A'.repeat(65_000)}` }).expect(400);
    });
  });

  describe('lost and found', () => {
    const item = { description: 'Black umbrella', foundWhere: 'Hall', foundOn: '2026-01-05', privateNote: 'Wooden handle' };
    const add = async (over: object = {}) => (await send(fx.librarian, 'post', '/found-items', { ...item, ...over }).expect(201)).body.itemId as string;
    const mine = async (user: TestUser) => (await send(user, 'get', '/found-items').expect(200)).body;
    const claim = (user: TestUser, id: string) => send(user, 'post', `/found-items/${id}/claim`, { message: 'It has a wooden handle' });
    beforeEach(() => db.query(`DELETE FROM "found_items"`));

    it("shows readers what was found, never the staff's note or others' claims", async () => {
      const id = await add();
      await claim(fx.readerB, id).expect(204);
      expect(await mine(fx.readerA)).toEqual([
        { itemId: id, description: 'Black umbrella', foundWhere: 'Hall', foundOn: '2026-01-05', myClaim: null },
      ]);
      await send(fx.readerA, 'get', '/found-items/all').expect(403);
      await send(fx.readerA, 'post', '/found-items', item).expect(403);
      await send(fx.readerA, 'post', `/found-items/${id}/return`, { claimantUserId: fx.readerA.userId }).expect(403);
      await send(fx.librarian, 'post', '/found-items', { ...item, foundOn: '2099-01-01' }).expect(400);
    });

    it('goes to one claimant, and tells the others', async () => {
      const id = await add();
      await claim(fx.readerA, id).expect(204);
      await claim(fx.readerA, id).expect(409);
      await claim(fx.readerB, id).expect(204);
      await send(fx.librarian, 'post', `/found-items/${id}/dispose`).expect(409);
      const [listed] = (await send(fx.librarian, 'get', '/found-items/all').expect(200)).body;
      expect(listed).toMatchObject({ privateNote: 'Wooden handle', status: 'FOUND', claims: [{ status: 'OPEN' }, { status: 'OPEN' }] });
      await send(fx.librarian, 'post', `/found-items/${id}/return`, { claimantUserId: fx.readerA.userId }).expect(204);
      expect(await mine(fx.readerA)).toMatchObject([{ myClaim: 'ACCEPTED' }]);
      expect(await mine(fx.readerB)).toMatchObject([{ myClaim: 'DECLINED' }]);
      expect(await mine(fx.librarian)).toEqual([]);
      await claim(fx.librarian, id).expect(409);
      const told = await db.query(`SELECT "user_id", "event_type" FROM "notifications" WHERE "dedupe_key" LIKE 'found-%' AND "dedupe_key" LIKE $1`, [`%${id}%`]);
      expect(told.map((n: any) => n.event_type).sort()).toEqual([
        'FOUND_ITEM_CLAIMED', 'FOUND_ITEM_CLAIMED', 'FOUND_ITEM_DECLINED', 'FOUND_ITEM_RETURNED',
      ]);
    });

    it('lets a reader take back a claim, and staff decline one', async () => {
      const id = await add();
      await claim(fx.readerA, id).expect(204);
      await send(fx.readerA, 'delete', `/found-items/${id}/claim`).expect(204);
      await claim(fx.readerA, id).expect(204);
      await send(fx.librarian, 'post', `/found-items/${id}/claims/${fx.readerA.userId}/decline`).expect(204);
      await send(fx.readerA, 'delete', `/found-items/${id}/claim`).expect(404);
      await send(fx.librarian, 'post', `/found-items/${id}/dispose`).expect(204);
      await send(fx.librarian, 'put', `/found-items/${id}`, item).expect(409);
    });
  });

  describe('suggestion box', () => {
    const write = (user: TestUser, body: string, anonymous = false) => send(user, 'post', '/feedback', { body, anonymous }).expect(204);
    const all = async () => (await send(fx.librarian, 'get', '/feedback').expect(200)).body;
    beforeEach(() => db.query(`DELETE FROM "feedback_messages"`));

    it('answers a reader once', async () => {
      await write(fx.readerA, 'Longer hours please');
      await send(fx.readerA, 'get', '/feedback').expect(403);
      const [m] = await all();
      expect(m).toMatchObject({ body: 'Longer hours please', done: false, canReply: true });
      expect(m.senderName).toBeTruthy();
      await send(fx.librarian, 'post', `/feedback/${m.feedbackId}/reply`, { reply: 'From January' }).expect(204);
      await send(fx.librarian, 'post', `/feedback/${m.feedbackId}/reply`, { reply: 'No' }).expect(409);
      expect((await send(fx.readerA, 'get', '/feedback/mine').expect(200)).body).toMatchObject([{ done: true, reply: 'From January' }]);
      expect((await send(fx.readerB, 'get', '/feedback/mine').expect(200)).body).toEqual([]);
    });

    it('keeps nothing about who wrote anonymously', async () => {
      await write(fx.readerA, 'It is too cold', true);
      const [row] = await db.query(`SELECT *, "created_at" = date_trunc('day', "created_at") AS "dayOnly" FROM "feedback_messages"`);
      expect(row).toMatchObject({ sender_user_id: null, dayOnly: true });
      expect(await db.query(`SELECT 1 FROM "system_audit_logs" WHERE "new_value"::text LIKE '%too cold%'`)).toEqual([]);
      const [m] = await all();
      expect(m).toMatchObject({ senderName: null, canReply: false });
      await send(fx.librarian, 'post', `/feedback/${m.feedbackId}/reply`, { reply: 'Sorry' }).expect(409);
      await send(fx.librarian, 'post', `/feedback/${m.feedbackId}/done`, { done: true }).expect(204);
      expect(await all()).toMatchObject([{ done: true }]);
    });
  });
});
