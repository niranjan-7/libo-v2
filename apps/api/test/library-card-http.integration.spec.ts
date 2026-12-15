/**
 * Digital library cards over HTTP: every member gets a per-library card,
 * readers can only see and reissue their own, and only staff of the same
 * library can look a card up at the desk.
 */
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { AddLibraryCardNumbers1700000000003 } from '../src/database/tenant/migrations/1700000000003-AddLibraryCardNumbers';

const CARD_FORMAT = /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;

describe('Digital library cards over HTTP', () => {
  let fx: HttpFixture;
  let card: (libraryId: string, path: string) => string;
  let readerACard: string;

  beforeAll(async () => {
    fx = await createHttpFixture('cards');
    card = (libraryId, path) => fx.libPath(fx.orgId, libraryId, `/card${path}`);
    const { api, auth, libPath, orgId, lib1, owner, readerA } = fx;

    // Give reader A something for the desk to see: a loan, wallet credit and a fine.
    await fx.seedDemo(lib1);
    const inv = await api().get(libPath(orgId, lib1, '/inventory')).query({ status: 'AVAILABLE' }).set(auth(owner)).expect(200);
    await api()
      .post(libPath(orgId, lib1, '/circulation/checkout'))
      .set(auth(owner))
      .send({ barcode: inv.body.items[0].barcode, readerUserId: readerA.userId })
      .expect(201);
    await api().post(libPath(orgId, lib1, '/wallets/me/top-up')).set(auth(readerA)).send({ amount: 250 }).expect(200);
    await api()
      .post(libPath(orgId, lib1, '/fines'))
      .set(auth(owner))
      .send({ readerUserId: readerA.userId, fineType: 'MANUAL_CHARGE', amount: 30, notes: 'test' })
      .expect(201);
  }, 180000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  describe('my card', () => {
    it('gives a member their card for the library', async () => {
      const res = await fx.api().get(card(fx.lib1, '/me')).set(fx.auth(fx.readerA)).expect(200);
      expect(res.body.cardNumber).toMatch(CARD_FORMAT);
      expect(res.body).toMatchObject({ libraryId: fx.lib1, libraryName: 'Branch One', role: 'READER', status: 'ACTIVE' });
      expect(res.body.holderName).toContain('readera');
      readerACard = res.body.cardNumber;
    });

    it('gives every member a different card', async () => {
      const numbers = await Promise.all(
        [fx.readerA, fx.readerB, fx.librarian].map(async (u) => (await fx.api().get(card(fx.lib1, '/me')).set(fx.auth(u)).expect(200)).body.cardNumber),
      );
      expect(new Set(numbers).size).toBe(3);
    });

    it('has no card in a library the user is not a member of', async () => {
      // Reader: not allowed into library 2 at all
      await fx.api().get(card(fx.lib2, '/me')).set(fx.auth(fx.readerA)).expect(403);
      // An org admin can enter any library but holds no membership (so no card) in library 2.
      // (The owner does: creating a library makes its creator a member.)
      await fx.api().get(card(fx.lib2, '/me')).set(fx.auth(fx.admin)).expect(404);
      await fx.api().get(card(fx.lib2, '/me')).set(fx.auth(fx.owner)).expect(200);
    });
  });

  describe('desk lookup', () => {
    it("shows staff the holder's loans, wallet and fines", async () => {
      const res = await fx.api().get(card(fx.lib1, `/lookup/${readerACard}`)).set(fx.auth(fx.librarian)).expect(200);
      expect(res.body).toMatchObject({
        cardNumber: readerACard,
        userId: fx.readerA.userId,
        email: fx.readerA.email,
        role: 'READER',
        status: 'ACTIVE',
        outstandingFines: 30,
      });
      expect(res.body.wallet.balance).toBe(250);
      expect(res.body.activeLoans).toHaveLength(1);
      expect(res.body.activeLoans[0].readerUserId).toBe(fx.readerA.userId);
    });

    it('accepts the number however it was typed or scanned', async () => {
      const sloppy = readerACard.replace('-', ' ').toLowerCase();
      const res = await fx.api().get(card(fx.lib1, `/lookup/${encodeURIComponent(sloppy)}`)).set(fx.auth(fx.owner)).expect(200);
      expect(res.body.userId).toBe(fx.readerA.userId);
    });

    it('is staff-only', async () => {
      await fx.api().get(card(fx.lib1, `/lookup/${readerACard}`)).set(fx.auth(fx.readerB)).expect(403);
      await fx.api().get(card(fx.lib1, `/lookup/${readerACard}`)).set(fx.auth(fx.otherOwner)).expect(403);
      await fx.api().get(card(fx.lib1, `/lookup/${readerACard}`)).expect(401);
    });

    it("doesn't find a card through another library, even for the org owner", async () => {
      await fx.api().get(card(fx.lib2, `/lookup/${readerACard}`)).set(fx.auth(fx.owner)).expect(404);
    });

    it('answers unknown and malformed numbers the same way', async () => {
      const unknown = await fx.api().get(card(fx.lib1, '/lookup/00000-00000')).set(fx.auth(fx.owner)).expect(404);
      const malformed = await fx.api().get(card(fx.lib1, '/lookup/not-a-card')).set(fx.auth(fx.owner)).expect(404);
      expect(malformed.body.message).toBe(unknown.body.message);
    });
  });

  describe('reissue', () => {
    it('replaces a lost card and retires the old number', async () => {
      const old = readerACard;
      const res = await fx.api().post(card(fx.lib1, '/me/reissue')).set(fx.auth(fx.readerA)).expect(200);
      expect(res.body.cardNumber).toMatch(CARD_FORMAT);
      expect(res.body.cardNumber).not.toBe(old);

      await fx.api().get(card(fx.lib1, `/lookup/${old}`)).set(fx.auth(fx.owner)).expect(404);
      const found = await fx.api().get(card(fx.lib1, `/lookup/${res.body.cardNumber}`)).set(fx.auth(fx.owner)).expect(200);
      expect(found.body.userId).toBe(fx.readerA.userId);

      const audit = await fx.api().get(fx.libPath(fx.orgId, fx.lib1, '/audit-logs')).set(fx.auth(fx.owner)).expect(200);
      const items = Array.isArray(audit.body) ? audit.body : audit.body.items;
      expect(items.some((e: any) => e.action === 'LIBRARY_CARD_REISSUED')).toBe(true);
    });
  });

  describe('migration', () => {
    it('gives existing members a card when applied to a database that already has members', async () => {
      const tenant = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
      const migration = new AddLibraryCardNumbers1700000000003();
      const runner = tenant.createQueryRunner();
      try {
        await migration.down(runner);
        await migration.up(runner);
      } finally {
        await runner.release();
      }
      const rows = await tenant.query(`SELECT "card_number" FROM "library_memberships"`);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      for (const row of rows) expect(row.card_number).toMatch(CARD_FORMAT);
      expect(new Set(rows.map((r: any) => r.card_number)).size).toBe(rows.length);
    });
  });
});
