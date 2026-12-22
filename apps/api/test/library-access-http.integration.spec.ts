/**
 * HTTP-level authorization tests for library scope, the circulation desk and
 * per-reader ownership. Boots the real app so the guards actually run.
 * Requires the local PostgreSQL from .env.
 */
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';

describe('Library access control over HTTP', () => {
  let fx: HttpFixture;
  let api: HttpFixture['api'];
  let lib: HttpFixture['libPath'];
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  let ownerToken: string;
  let readerAToken: string;
  let readerAId: string;
  let readerBToken: string;
  let readerBId: string;
  let librarianToken: string;
  let orgId: string;
  let lib2: string;
  let lib1: string;
  let otherOrgLib: string;

  let readerALoanId: string;
  let readerAReservationId: string;
  let availableBarcodes: string[] = [];
  let editionIds: string[] = [];

  beforeAll(async () => {
    fx = await createHttpFixture('libaccess');
    api = fx.api;
    lib = fx.libPath;
    ({ orgId, lib1, lib2 } = fx);
    otherOrgLib = fx.otherLib;
    ownerToken = fx.owner.token;
    librarianToken = fx.librarian.token;
    readerAToken = fx.readerA.token;
    readerAId = fx.readerA.userId;
    readerBToken = fx.readerB.token;
    readerBId = fx.readerB.userId;

    // Demo catalog for library 1, and one loan + hold for reader A
    await fx.seedDemo(lib1);
    const inv = await api()
      .get(lib(orgId, lib1, '/inventory'))
      .query({ status: 'AVAILABLE' })
      .set(auth(ownerToken))
      .expect(200);
    availableBarcodes = inv.body.items.map((c: any) => c.barcode);
    editionIds = Array.from(new Set(inv.body.items.map((c: any) => c.editionId)));
    expect(availableBarcodes.length).toBeGreaterThanOrEqual(3);
    expect(editionIds.length).toBeGreaterThanOrEqual(2);

    const loan = await api()
      .post(lib(orgId, lib1, '/circulation/checkout'))
      .set(auth(ownerToken))
      .send({ barcode: availableBarcodes[0], readerUserId: readerAId })
      .expect(201);
    readerALoanId = loan.body.loanId;

    const reservation = await api()
      .post(lib(orgId, lib1, '/circulation/reservations'))
      .set(auth(readerAToken))
      .send({ editionId: editionIds[editionIds.length - 1] })
      .expect(201);
    readerAReservationId = reservation.body.reservationId;
  }, 120000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  describe('library scope', () => {
    it('lets a reader use the library they were approved for', async () => {
      await api().get(lib(orgId, lib1, '/catalog')).set(auth(readerAToken)).expect(200);
    });

    it("denies a reader access to another library in the same organization", async () => {
      await api().get(lib(orgId, lib2, '/catalog')).set(auth(readerAToken)).expect(403);
      await api().get(lib(orgId, lib2, '/circulation/loans')).set(auth(readerAToken)).expect(403);
      await api().get(lib(orgId, lib2, '/wallets/me')).set(auth(readerAToken)).expect(403);
      await api().get(lib(orgId, lib2, '/fines')).set(auth(readerAToken)).expect(403);
      await api().get(lib(orgId, lib2, '/floors')).set(auth(readerAToken)).expect(403);
    });

    it('denies a librarian access to a library they do not staff', async () => {
      await api().get(lib(orgId, lib2, '/inventory')).set(auth(librarianToken)).expect(403);
    });

    it('lets org owners into every library of their organization', async () => {
      await api().get(lib(orgId, lib2, '/catalog')).set(auth(ownerToken)).expect(200);
    });

    it("returns 404 for a library that belongs to another organization's tenant", async () => {
      await api().get(lib(orgId, otherOrgLib, '/catalog')).set(auth(ownerToken)).expect(404);
    });

    it('returns 404 (not 500) for a malformed library id', async () => {
      await api().get(lib(orgId, 'not-a-uuid', '/catalog')).set(auth(ownerToken)).expect(404);
    });

    it('rejects unauthenticated requests', async () => {
      await api().get(lib(orgId, lib1, '/catalog')).expect(401);
    });
  });

  describe('staff-only circulation desk', () => {
    it('denies readers the desk operations', async () => {
      await api()
        .post(lib(orgId, lib1, '/circulation/checkout'))
        .set(auth(readerBToken))
        .send({ barcode: availableBarcodes[1], readerUserId: readerBId })
        .expect(403);
      await api()
        .post(lib(orgId, lib1, '/circulation/return'))
        .set(auth(readerBToken))
        .send({ barcode: availableBarcodes[0] })
        .expect(403);
      await api().get(lib(orgId, lib1, '/circulation/stats')).set(auth(readerBToken)).expect(403);
      await api()
        .post(lib(orgId, lib1, '/inventory'))
        .set(auth(readerBToken))
        .send({})
        .expect(403);
    });

    it('lets a librarian run checkout in their own library', async () => {
      const res = await api()
        .post(lib(orgId, lib1, '/circulation/checkout'))
        .set(auth(librarianToken))
        .send({ barcode: availableBarcodes[1], readerUserId: readerBId })
        .expect(201);
      expect(res.body.readerUserId).toBe(readerBId);
      await api().get(lib(orgId, lib1, '/circulation/stats')).set(auth(librarianToken)).expect(200);
    });

    it('still keeps admin-only routes away from librarians', async () => {
      await api()
        .put(lib(orgId, lib1, '/circulation/policy'))
        .set(auth(librarianToken))
        .send({ loanPeriodDays: 14 })
        .expect(403);
    });
  });

  describe('per-reader ownership', () => {
    it("never returns another reader's loans", async () => {
      const own = await api().get(lib(orgId, lib1, '/circulation/loans')).set(auth(readerBToken)).expect(200);
      expect(own.body.items.every((l: any) => l.readerUserId === readerBId)).toBe(true);

      const spoofed = await api()
        .get(lib(orgId, lib1, '/circulation/loans'))
        .query({ readerUserId: readerAId })
        .set(auth(readerBToken))
        .expect(200);
      expect(spoofed.body.items.some((l: any) => l.readerUserId === readerAId)).toBe(false);
    });

    it("never returns another reader's reservations", async () => {
      const res = await api()
        .get(lib(orgId, lib1, '/circulation/reservations'))
        .query({ readerUserId: readerAId })
        .set(auth(readerBToken))
        .expect(200);
      expect(res.body.items.some((r: any) => r.readerUserId === readerAId)).toBe(false);
    });

    it('lets staff see every reader', async () => {
      const res = await api()
        .get(lib(orgId, lib1, '/circulation/loans'))
        .query({ readerUserId: readerAId })
        .set(auth(librarianToken))
        .expect(200);
      expect(res.body.items.some((l: any) => l.loanId === readerALoanId)).toBe(true);
    });

    it("blocks a reader from extending someone else's loan", async () => {
      await api()
        .post(lib(orgId, lib1, `/circulation/loans/${readerALoanId}/extend`))
        .set(auth(readerBToken))
        .expect(403);
    });

    it('lets a reader extend their own loan', async () => {
      // Renewing counts from today, so a loan taken out today has nothing to gain.
      const db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
      await db.query(`UPDATE "loans" SET "due_at" = NOW() + INTERVAL '2 days' WHERE "loan_id" = $1`, [readerALoanId]);
      const res = await api()
        .post(lib(orgId, lib1, `/circulation/loans/${readerALoanId}/extend`))
        .set(auth(readerAToken))
        .expect(201);
      expect(res.body.loanId).toBe(readerALoanId);
    });

    it('blocks a reader from placing a hold on behalf of someone else', async () => {
      await api()
        .post(lib(orgId, lib1, '/circulation/reservations'))
        .set(auth(readerBToken))
        .send({ editionId: editionIds[0], readerUserId: readerAId })
        .expect(403);
    });

    it("blocks a reader from cancelling someone else's reservation", async () => {
      await api()
        .post(lib(orgId, lib1, `/circulation/reservations/${readerAReservationId}/cancel`))
        .set(auth(readerBToken))
        .expect(403);
    });

    it('lets a reader cancel their own reservation', async () => {
      const res = await api()
        .post(lib(orgId, lib1, `/circulation/reservations/${readerAReservationId}/cancel`))
        .set(auth(readerAToken))
        .expect(201);
      expect(res.body.status).toBe('CANCELLED');
    });

    it("keeps other members' wallets admin-only", async () => {
      await api().get(lib(orgId, lib1, `/wallets/${readerAId}`)).set(auth(readerBToken)).expect(403);
    });
  });
});
