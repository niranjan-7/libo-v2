/**
 * HTTP-level authorization tests.
 *
 * Unlike the other integration suites (which call services directly), these
 * boot the real Nest app and send HTTP requests, so the guards actually run.
 * Requires the local PostgreSQL from .env.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request = require('supertest');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cookieParser = require('cookie-parser');
import { AppModule } from '../src/app.module';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

describe('Library access control over HTTP', () => {
  let app: INestApplication;
  let controlPlane: DataSource;

  const suffix = `${Date.now()}`.slice(-8);
  const password = 'Password123!';

  let ownerToken: string;
  let readerAToken: string;
  let readerAId: string;
  let readerBToken: string;
  let readerBId: string;
  let librarianToken: string;
  const createdUserIds: string[] = [];

  let orgId: string;
  let lib1: string;
  let lib2: string;
  let otherOrgId: string;
  let otherOrgLib: string;

  let readerALoanId: string;
  let readerAReservationId: string;
  let availableBarcodes: string[] = [];
  let editionIds: string[] = [];

  const api = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const lib = (o: string, l: string, path: string) => `/api/v1/organizations/${o}/libraries/${l}${path}`;

  async function register(label: string) {
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ email: `${label}_${suffix}@access-test.local`, password, displayName: `${label} ${suffix}` })
      .expect(201);
    createdUserIds.push(res.body.user.userId);
    return { token: res.body.token as string, userId: res.body.user.userId as string };
  }

  async function approveReader(token: string, libraryId: string) {
    const req = await api()
      .post(`/api/v1/libraries/${libraryId}/access-requests`)
      .set(auth(token))
      .send({ notes: 'test' })
      .expect(201);
    await api()
      .post(lib(orgId, libraryId, `/access-requests/${req.body.requestId}/approve`))
      .set(auth(ownerToken))
      .send({})
      .expect((r) => expect([200, 201]).toContain(r.status));
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    controlPlane = app.get(DataSource);

    // Owner + organization with two libraries
    const owner = await register('owner');
    ownerToken = owner.token;
    const org = await api()
      .post('/api/v1/organizations')
      .set(auth(ownerToken))
      .send({ name: `Access Org ${suffix}`, slug: `access-org-${suffix}`, initialLibraryName: 'Branch One' })
      .expect(201);
    orgId = org.body.organization.organizationId;
    lib1 = org.body.libraries[0].libraryId;
    const second = await api()
      .post(`/api/v1/organizations/${orgId}/libraries`)
      .set(auth(ownerToken))
      .send({ name: 'Branch Two', slug: `branch-two-${suffix}` })
      .expect(201);
    lib2 = second.body.libraryId ?? second.body.library?.libraryId;
    expect(lib2).toBeDefined();

    // A second, unrelated organization (different tenant database)
    const otherOwner = await register('otherowner');
    const otherOrg = await api()
      .post('/api/v1/organizations')
      .set(auth(otherOwner.token))
      .send({ name: `Other Org ${suffix}`, slug: `other-org-${suffix}`, initialLibraryName: 'Elsewhere' })
      .expect(201);
    otherOrgId = otherOrg.body.organization.organizationId;
    otherOrgLib = otherOrg.body.libraries[0].libraryId;

    // Two readers approved for library 1 only
    const a = await register('readera');
    readerAToken = a.token;
    readerAId = a.userId;
    const b = await register('readerb');
    readerBToken = b.token;
    readerBId = b.userId;
    await approveReader(readerAToken, lib1);
    await approveReader(readerBToken, lib1);

    // Librarian invited to library 1
    const invite = await api()
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .set(auth(ownerToken))
      .send({ email: `librarian_${suffix}@access-test.local`, proposedRole: 'LIBRARIAN', targetLibraryId: lib1 })
      .expect(201);
    const librarian = await register('librarian');
    librarianToken = librarian.token;
    await api()
      .post('/api/v1/invitations/accept')
      .set(auth(librarianToken))
      .send({ token: invite.body.token })
      .expect((r) => expect([200, 201]).toContain(r.status));

    // Catalog for library 1 (auto-seeded on first read) and one loan for reader A
    await api().get(lib(orgId, lib1, '/catalog')).set(auth(ownerToken)).expect(200);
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
    if (!app) return;
    const tenantDbs: string[] = [];
    for (const id of [orgId, otherOrgId].filter(Boolean)) {
      const rows = await controlPlane.query(
        `SELECT "database_name" FROM "tenant_database_registry" WHERE "organization_id" = $1`,
        [id],
      );
      if (rows[0]) tenantDbs.push(rows[0].database_name);
    }
    await app.get(TenantConnectionService).onApplicationShutdown();
    for (const db of tenantDbs) {
      try {
        await controlPlane.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [db],
        );
        await controlPlane.query(`DROP DATABASE IF EXISTS "${db}"`);
      } catch (err) {
        console.warn('Could not drop test tenant db', db, err);
      }
    }
    for (const id of [orgId, otherOrgId].filter(Boolean)) {
      await controlPlane.query(`DELETE FROM "libraries_directory" WHERE "organization_id" = $1`, [id]).catch(() => undefined);
      await controlPlane.query(`DELETE FROM "control_plane_audit_logs" WHERE "organization_id" = $1`, [id]).catch(() => undefined);
      await controlPlane.query(`DELETE FROM "organizations" WHERE "organization_id" = $1`, [id]).catch(() => undefined);
    }
    for (const id of createdUserIds) {
      await controlPlane.query(`DELETE FROM "users" WHERE "user_id" = $1`, [id]).catch(() => undefined);
    }
    await app.close();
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
