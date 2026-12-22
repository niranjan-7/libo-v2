/** Public reader profiles and following, and parents looking after children's cards, over HTTP. */
import { DataSource } from 'typeorm';
import { AddChildRequest, FamilyDto, MAX_CHILDREN } from '@library/contracts';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

const yearsAgo = (years: number) => {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
};

describe('Reader profiles and families over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let controlPlane: DataSource;
  let copies: { barcode: string; bookId: string; editionId: string }[];

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, lib = fx.lib1) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, lib, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const borrow = (userId: string, barcode: string) => send(fx.librarian, 'post', '/circulation/checkout', { barcode, readerUserId: userId });
  const giveBack = (barcode: string) => send(fx.librarian, 'post', '/circulation/return', { barcode });
  const cardOf = async (userId: string) =>
    (await db.query(`SELECT "card_number" AS "card" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [fx.lib1, userId]))[0]?.card;

  beforeAll(async () => {
    fx = await createHttpFixture('family');
    controlPlane = fx.app.get(DataSource);
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    await fx.seedDemo(fx.lib1);
    copies = await db.query(
      `SELECT DISTINCT ON (e."book_id") c."barcode", e."book_id" AS "bookId", e."edition_id" AS "editionId"
       FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") WHERE c."library_id" = $1 AND c."status" = 'AVAILABLE' ORDER BY e."book_id"`,
      [fx.lib1],
    );
  }, 60_000);
  afterAll(async () => {
    const children = await db.query(`SELECT "user_id" AS "id" FROM "reader_profiles" WHERE "display_name" LIKE 'Child %' OR "display_name" = 'Deleted account'`);
    await controlPlane.query(`DELETE FROM "users" WHERE "user_id" = ANY($1::uuid[])`, [children.map((c: { id: string }) => c.id)]);
    await fx?.teardown();
  }, 60_000);

  describe('public profiles', () => {
    const save = (user: TestUser, change: object) => send(user, 'put', '/profiles/me', { visible: true, showShelf: true, about: 'Hello', ...change });
    const seen = async () => (await send(fx.readerB, 'get', `/profiles/${fx.readerA.userId}`).expect(200)).body;
    const feed = async () => (await send(fx.readerB, 'get', '/profiles/feed').expect(200)).body.map((i: any) => i.kind).sort();

    beforeAll(async () => {
      await borrow(fx.readerA.userId, copies[0].barcode).expect(201);
      await giveBack(copies[0].barcode);
      await db.query(`INSERT INTO "reviews" ("user_id", "book_id", "rating", "title", "body") VALUES ($1, $2, 5, 'Lovely', 'Read it.')`, [
        fx.readerA.userId,
        copies[0].bookId,
      ]);
    });

    it('are private until the reader says otherwise', async () => {
      expect((await send(fx.readerA, 'get', '/profiles/me').expect(200)).body).toMatchObject({ visible: false, allowed: true, followers: 0, following: [] });
      await send(fx.readerB, 'get', `/profiles/${fx.readerA.userId}`).expect(404);
      await send(fx.readerB, 'post', `/profiles/${fx.readerA.userId}/follow`).expect(404);
      expect((await send(fx.readerB, 'get', '/profiles').expect(200)).body).toEqual([]);
    });

    it('show reviews, and the shelf only if chosen', async () => {
      await save(fx.readerA, { showShelf: false }).expect(200);
      expect(await seen()).toMatchObject({ about: 'Hello', following: false, shelf: null, reviews: [{ title: 'Lovely', bookId: copies[0].bookId }] });
      await save(fx.readerA, {}).expect(200);
      expect((await seen()).shelf).toEqual([expect.objectContaining({ bookId: copies[0].bookId })]);
      expect(JSON.stringify(await seen())).not.toContain('@');
      expect((await send(fx.readerB, 'get', '/profiles?search=READERA').expect(200)).body).toHaveLength(1);
      expect((await send(fx.readerB, 'get', '/profiles?search=nobody').expect(200)).body).toHaveLength(0);
      await fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/profiles')).set(fx.auth(fx.otherOwner)).expect(403);
    });

    it('bring followed readers’ news, for as long as they are public', async () => {
      await send(fx.readerB, 'post', `/profiles/${fx.readerA.userId}/follow`).expect(204);
      await send(fx.readerB, 'post', `/profiles/${fx.readerA.userId}/follow`).expect(204);
      await send(fx.readerB, 'post', `/profiles/${fx.readerB.userId}/follow`).expect(400);
      expect(await feed()).toEqual(['FINISHED', 'REVIEW']);
      expect((await send(fx.readerA, 'get', '/profiles/me').expect(200)).body.followers).toBe(1);

      // No reading history: nothing about books read
      await send(fx.readerA, 'put', '/reading/preferences', { keepHistory: false }).expect(200);
      expect(await feed()).toEqual(['REVIEW']);
      expect((await seen()).shelf).toBeNull();
      await send(fx.readerA, 'put', '/reading/preferences', { keepHistory: true }).expect(200);

      await save(fx.readerA, { visible: false }).expect(200);
      expect(await feed()).toEqual([]);
      expect((await send(fx.readerB, 'get', '/profiles/me').expect(200)).body.following).toEqual([]);
      await save(fx.readerA, {}).expect(200);
      expect(await feed()).toEqual(['FINISHED', 'REVIEW']);
      await send(fx.readerB, 'delete', `/profiles/${fx.readerA.userId}/follow`).expect(204);
      expect(await feed()).toEqual([]);
    });
  });

  describe('families', () => {
    const child = (change: Partial<AddChildRequest> = {}): AddChildRequest => ({
      name: 'Child One', dateOfBirth: yearsAgo(8), consent: true, maxLoans: 1, childrenOnly: false, ...change,
    });
    const add = async (user: TestUser, change?: Partial<AddChildRequest>) =>
      (await send(user, 'post', '/family', child(change)).expect(201)).body.userId as string;
    const family = async (user: TestUser): Promise<FamilyDto> => (await send(user, 'get', '/family').expect(200)).body;
    const inbox = (userId: string) => db.query(`SELECT "title", "event_type" AS "type" FROM "notifications" WHERE "user_id" = $1 ORDER BY "created_at"`, [userId]);
    let parent: TestUser;
    let kid: string;

    beforeAll(async () => {
      parent = fx.readerB;
      kid = await add(parent);
    });

    it('need the parent’s consent and a child under 18', async () => {
      await send(parent, 'post', '/family', child({ consent: false })).expect(400);
      await send(parent, 'post', '/family', child({ dateOfBirth: yearsAgo(18) })).expect(400);
      await send(parent, 'post', '/family', child({ dateOfBirth: '2999-01-01' })).expect(400);
      const [link] = await db.query(`SELECT * FROM "family_links" WHERE "child_user_id" = $1`, [kid]);
      expect(link).toMatchObject({ guardian_user_id: parent.userId, own_sign_in: false, consent_at: expect.any(Date) });
      expect(JSON.stringify(link)).not.toContain(yearsAgo(8)); // only the 18th birthday is kept
      // Nothing half-made is left behind by the refused ones
      const [{ count }] = await controlPlane.query(
        `SELECT COUNT(*)::int AS "count" FROM "org_memberships" m JOIN "users" u USING ("user_id") WHERE m."organization_id" = $1 AND u."status" = 'MANAGED'`,
        [fx.orgId],
      );
      expect(count).toBe(1);
    });

    it('never show the made-up address, or let anyone sign in with it', async () => {
      const [{ email }] = await controlPlane.query(`SELECT "email" FROM "users" WHERE "user_id" = $1`, [kid]);
      const lookup = (await send(fx.librarian, 'get', `/card/lookup/${await cardOf(kid)}`).expect(200)).body;
      expect(lookup).toMatchObject({ holderName: 'Child One', email: null });
      const members = (await fx.api().get(`/api/v1/organizations/${fx.orgId}/members`).set(fx.auth(fx.owner)).expect(200)).text;
      const found = (await send(fx.librarian, 'get', '/quick-find?q=Child').expect(200)).text;
      const everywhere = [members, found, JSON.stringify(await family(parent)), (await send(parent, 'get', `/family/${kid}/data`).expect(200)).text];
      for (const text of everywhere) expect(text).not.toContain('.invalid');
      await fx.api().post('/api/v1/auth/login').send({ email, password: '!' }).expect(401);
      await fx.api().patch(`/api/v1/organizations/${fx.orgId}/members/${kid}`).set(fx.auth(fx.owner)).send({ role: 'LIBRARIAN' }).expect(400);
    });

    it('let the parent see, renew, reserve and pay for the child', async () => {
      const loanId = (await borrow(kid, copies[1].barcode).expect(201)).body.loanId;
      const fineId = (await send(fx.owner, 'post', '/fines', { readerUserId: kid, fineType: 'DAMAGE_FEE', amount: 40 }).expect(201)).body.fineId;
      await db.query(`UPDATE "loans" SET "due_at" = NOW() + INTERVAL '1 day' WHERE "loan_id" = $1`, [loanId]);
      expect((await family(parent)).children[0]).toMatchObject({
        name: 'Child One', adult: false, maxLoans: 1, card: { cardNumber: await cardOf(kid) }, loans: [{ loanId }], fines: [{ fineId, outstandingAmount: 40 }],
      });
      // The parent hears about it, by the child's name
      const titles = (await inbox(parent.userId)).map((n: any) => n.title);
      expect(titles.filter((t: string) => t.startsWith('Child One: ')).length).toBeGreaterThanOrEqual(1);
      expect(await inbox(kid)).toEqual([]);

      await send(parent, 'post', `/family/${kid}/loans/${loanId}/renew`).expect(200);
      const hold = (await send(parent, 'post', `/family/${kid}/holds`, { editionId: copies[2].editionId }).expect(201)).body;
      expect(hold.readerUserId).toBe(kid);
      await send(parent, 'post', `/family/${kid}/holds/${hold.reservationId}/cancel`).expect(200);

      await send(parent, 'post', `/family/${kid}/fines/${fineId}/pay`).expect(400); // the wallet is empty
      await db.query(`UPDATE "wallets" SET "balance_cache" = 100 WHERE "user_id" = $1 AND "library_id" = $2`, [parent.userId, fx.lib1]);
      expect((await send(parent, 'post', `/family/${kid}/fines/${fineId}/pay`).expect(200)).body.newWalletBalance).toBe(60);
      expect(await db.query(`SELECT 1 FROM "wallets" WHERE "user_id" = $1 AND "balance_cache" <> 0`, [kid])).toEqual([]);
    });

    it('give nobody else any of that', async () => {
      const [{ loan_id: loanId }] = await db.query(`SELECT "loan_id" FROM "loans" WHERE "reader_user_id" = $1`, [kid]);
      const [{ loan_id: others }] = await db.query(`SELECT "loan_id" FROM "loans" WHERE "reader_user_id" = $1`, [fx.readerA.userId]);
      for (const user of [fx.readerA, fx.librarian]) {
        await send(user, 'post', `/family/${kid}/loans/${loanId}/renew`).expect(404);
        await send(user, 'post', `/family/${kid}/holds`, { editionId: copies[2].editionId }).expect(404);
        await send(user, 'put', `/family/${kid}/limits`, { maxLoans: null, childrenOnly: false }).expect(404);
        await send(user, 'post', `/family/${kid}/card`).expect(404);
        await send(user, 'get', `/family/${kid}/data`).expect(404);
        await send(user, 'delete', `/family/${kid}`).expect(404);
      }
      await send(parent, 'post', `/family/${kid}/loans/${others}/renew`).expect(403);
      await send(parent, 'post', `/family/${fx.readerA.userId}/holds`, { editionId: copies[2].editionId }).expect(404);
      await send(fx.readerA, 'get', `/members/${kid}/family`).expect(403);
    });

    it('keep to the parent’s limits at the desk', async () => {
      const limits = (maxLoans: number | null, childrenOnly: boolean) => send(parent, 'put', `/family/${kid}/limits`, { maxLoans, childrenOnly }).expect(204);
      expect((await borrow(kid, copies[2].barcode).expect(400)).text).toContain('limit (1)');
      await limits(3, true);
      expect((await borrow(kid, copies[2].barcode).expect(400)).text).toContain("children's books");
      await send(parent, 'post', `/family/${kid}/holds`, { editionId: copies[2].editionId }).expect(400);
      await send(fx.librarian, 'put', `/catalog/${copies[2].bookId}/audience`, { audience: 'CHILDREN' }).expect(200);
      await borrow(kid, copies[2].barcode).expect(201);
      await limits(50, false); // never above the library's own
      expect(await db.query(`SELECT "max_loans" FROM "family_links" WHERE "child_user_id" = $1`, [kid])).toEqual([{ max_loans: 50 }]);
    });

    it('sign children up for events, and count their books for challenges', async () => {
      const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      await send(fx.librarian, 'post', '/events', {
        kind: 'STORY_TIME', title: 'Stories', description: '', place: 'Corner', date, startTime: '10:00', endTime: '11:00', capacity: null, audience: 'CHILDREN',
        bookId: null, repeat: null,
      }).expect(201);
      const { events, people } = (await send(parent, 'get', '/events').expect(200)).body;
      expect(people.map((p: any) => p.userId)).toEqual([parent.userId, kid]);
      await send(parent, 'post', `/events/${events[0].eventId}/signups`, { userId: kid, laterToo: false }).expect(200);
      await send(parent, 'delete', `/events/${events[0].eventId}/signups/${kid}`).expect(204);
      const today = new Date().toISOString().slice(0, 10);
      await send(fx.librarian, 'post', '/challenges', {
        title: 'Kids', description: '', targetBooks: 5, startsOn: today, endsOn: date, categoryId: null, audience: null, leaderboard: true,
      }).expect(201);
      expect((await send(parent, 'get', '/challenges').expect(200)).body.challenges[0].progress.map((p: any) => p.name)).toEqual([
        expect.stringContaining('readerb'), 'Child One',
      ]);
    });

    it('have a new number for a lost card, and a card at another branch', async () => {
      const before = await cardOf(kid);
      await send(parent, 'post', `/family/${kid}/card`).expect(204);
      expect(await cardOf(kid)).not.toBe(before);
      await send(parent, 'post', `/family/${kid}/card`, undefined, fx.lib2).expect(403); // the parent isn't a member there
    });

    it('stop at a sensible size, even when asked all at once', async () => {
      const admin = fx.librarian;
      const results = await Promise.all(Array.from({ length: MAX_CHILDREN + 2 }, (_, i) => send(admin, 'post', '/family', child({ name: `Child x${i}` }))));
      expect(results.filter((r) => r.status === 201)).toHaveLength(MAX_CHILDREN);
      expect(results.filter((r) => r.status === 400)).toHaveLength(2);
    });

    it('keep the parent’s account until the children’s cards are dealt with', async () => {
      const check = (await fx.api().get('/api/v1/account/deletion').set(fx.auth(parent)).expect(200)).body;
      expect(check.blockers.join()).toContain('Child One');
      const small = await add(parent, { name: 'Child Two' });
      await send(parent, 'delete', `/family/${kid}`).expect(409); // books are still out
      await send(parent, 'delete', `/family/${small}`).expect(204);
      expect((await family(parent)).children.map((c) => c.name)).toEqual(['Child One']);
      expect((await controlPlane.query(`SELECT "status" FROM "users" WHERE "user_id" = $1`, [small]))[0].status).toBe('DELETED');
    });

    it('give a child their own sign-in at the desk, while the parent keeps seeing the card', async () => {
      const email = `child-${Date.now()}@access-test.local`;
      const own = (address: string) => send(fx.librarian, 'post', `/members/${kid}/own-sign-in`, { email: address });
      await own(parent.email).expect(409);
      expect((await send(fx.librarian, 'get', `/members/${kid}/family`).expect(200)).body).toMatchObject({ managed: true, guardian: { userId: parent.userId } });
      const { token } = (await own(email).expect(200)).body;
      await own('another@access-test.local').expect(409);
      await fx.api().post('/api/v1/first-sign-in').send({ token, password: 'Password123!' }).expect(200);
      const login = await fx.api().post('/api/v1/auth/login').send({ email, password: 'Password123!' }).expect((r) => expect(r.status).toBeLessThan(300));
      const me: TestUser = { token: login.body.token, userId: kid, email };

      expect(await family(me)).toMatchObject({ allowed: false, guardianName: expect.stringContaining('readerb'), children: [] });
      await send(me, 'post', '/family', child()).expect(400);
      await send(me, 'put', '/profiles/me', { visible: true, showShelf: true, about: '' }).expect(403);
      expect((await family(parent)).children[0]).toMatchObject({ ownSignIn: true, loans: [expect.anything(), expect.anything()] });
      await send(parent, 'get', `/family/${kid}/data`).expect(400);
    });

    it('end the day the child turns 18', async () => {
      await db.query(`UPDATE "family_links" SET "adult_on" = CURRENT_DATE, "max_loans" = 0 WHERE "child_user_id" = $1`, [kid]);
      expect((await family(parent)).children[0]).toMatchObject({ adult: true, card: null, loans: [], fines: [] });
      const [{ loan_id: loanId }] = await db.query(`SELECT "loan_id" FROM "loans" WHERE "reader_user_id" = $1 AND "returned_at" IS NULL`, [kid]);
      await send(parent, 'post', `/family/${kid}/loans/${loanId}/renew`).expect(404);
      await borrow(kid, copies[3].barcode).expect(201); // the limit is gone too
      await send(parent, 'delete', `/family/${kid}`).expect(204);
      expect((await controlPlane.query(`SELECT "status" FROM "users" WHERE "user_id" = $1`, [kid]))[0].status).toBe('ACTIVE');
    });

    it('are linked by staff for a card that already exists, and both are told', async () => {
      const link = (change: object = {}) =>
        send(fx.librarian, 'post', `/members/${fx.readerA.userId}/guardian`, { guardianCardNumber: '', dateOfBirth: yearsAgo(16), consent: true, ...change });
      const guardianCardNumber = await cardOf(parent.userId);
      await link({ guardianCardNumber: await cardOf(fx.readerA.userId) }).expect(400);
      await link({ guardianCardNumber, consent: false }).expect(400);
      await send(fx.readerA, 'put', '/profiles/me', { visible: true, showShelf: true, about: '' }).expect(200);
      await link({ guardianCardNumber }).expect(204);
      await link({ guardianCardNumber }).expect(409);
      expect((await inbox(fx.readerA.userId)).at(-1)).toMatchObject({ type: 'FAMILY_LINKED' });
      expect((await inbox(parent.userId)).at(-1)).toMatchObject({ type: 'FAMILY_LINKED' });
      await send(parent, 'get', `/profiles/${fx.readerA.userId}`).expect(404);
      // No chains, and nobody who works here
      await send(fx.owner, 'post', `/members/${parent.userId}/guardian`, {
        guardianCardNumber: await cardOf(fx.readerA.userId), dateOfBirth: yearsAgo(16), consent: true,
      }).expect(400);
      await send(fx.owner, 'post', `/members/${fx.librarian.userId}/guardian`, { guardianCardNumber, dateOfBirth: yearsAgo(16), consent: true }).expect(400);

      await send(fx.librarian, 'delete', `/members/${fx.readerA.userId}/guardian`).expect(204);
      await send(fx.librarian, 'delete', `/members/${fx.readerA.userId}/guardian`).expect(404);
      expect((await send(fx.readerA, 'get', '/profiles/me').expect(200)).body).toMatchObject({ allowed: true, visible: false }); // stays hidden
    });
  });
});
