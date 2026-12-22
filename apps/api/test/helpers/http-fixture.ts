/**
 * Shared fixture for HTTP-level integration tests.
 *
 * Boots the real Nest app (so guards run) against the local PostgreSQL from
 * .env and builds a small world:
 *
 *   org  ── lib1: owner, admin, librarian (lib1), readerA + readerB (lib1)
 *       └─ lib2: nobody except org owner/admin
 *   otherOrg ── otherLib: otherOwner
 *
 * Call `teardown()` in afterAll: it drops the tenant databases and deletes the
 * control-plane rows it created.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request = require('supertest');
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { TenantConnectionService } from '../../src/modules/tenant-connection/tenant-connection.service';

export interface TestUser {
  token: string;
  userId: string;
  email: string;
}

export interface HttpFixture {
  app: INestApplication;
  api: () => ReturnType<typeof request>;
  auth: (user: TestUser) => { Authorization: string };
  libPath: (orgId: string, libraryId: string, path: string) => string;
  owner: TestUser;
  admin: TestUser;
  librarian: TestUser;
  readerA: TestUser;
  readerB: TestUser;
  otherOwner: TestUser;
  orgId: string;
  lib1: string;
  lib2: string;
  otherOrgId: string;
  otherLib: string;
  register: (label: string) => Promise<TestUser>;
  /** Loads the demo catalog, racks, floor plan and copies into a library (as the org owner). */
  seedDemo: (libraryId: string) => Promise<void>;
  teardown: () => Promise<void>;
}

const PASSWORD = 'Password123!';

export async function createHttpFixture(name: string): Promise<HttpFixture> {
  // Suites run side by side, so the name has to survive the cut as well as the time.
  const suffix = `${name}${Date.now().toString(36)}`.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-14);

  // Tests trigger jobs directly; the cron schedule must not fire mid-test.
  process.env.SCHEDULED_JOBS_ENABLED = 'false';
  // Nor may a developer's own mail server get test messages.
  process.env.SMTP_HOST = '';
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const controlPlane = app.get(DataSource);
  const api = () => request(app.getHttpServer());
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
  const libPath = (o: string, l: string, path: string) => `/api/v1/organizations/${o}/libraries/${l}${path}`;

  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  const register = async (label: string): Promise<TestUser> => {
    const email = `${label}_${suffix}@access-test.local`;
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD, displayName: `${label} ${suffix}` })
      .expect(201);
    createdUserIds.push(res.body.user.userId);
    return { token: res.body.token, userId: res.body.user.userId, email };
  };

  const createOrg = async (owner: TestUser, slug: string, libraryName: string) => {
    const res = await api()
      .post('/api/v1/organizations')
      .set(auth(owner))
      .send({ name: `Org ${slug}`, slug, initialLibraryName: libraryName })
      .expect(201);
    createdOrgIds.push(res.body.organization.organizationId);
    return { orgId: res.body.organization.organizationId as string, libraryId: res.body.libraries[0].libraryId as string };
  };

  const inviteAndAccept = async (orgId: string, by: TestUser, label: string, body: Record<string, unknown>) => {
    const user = await register(label);
    const invite = await api()
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .set(auth(by))
      .send({ email: user.email, ...body })
      .expect(201);
    await api()
      .post('/api/v1/invitations/accept')
      .set(auth(user))
      .send({ token: invite.body.token })
      .expect((r) => expect([200, 201]).toContain(r.status));
    return user;
  };

  const owner = await register('owner');
  const { orgId, libraryId: lib1 } = await createOrg(owner, `acc-org-${suffix}`, 'Branch One');
  const second = await api()
    .post(`/api/v1/organizations/${orgId}/libraries`)
    .set(auth(owner))
    .send({ name: 'Branch Two', slug: `branch-two-${suffix}` })
    .expect(201);
  const lib2: string = second.body.libraryId ?? second.body.library?.libraryId;

  const otherOwner = await register('otherowner');
  const { orgId: otherOrgId, libraryId: otherLib } = await createOrg(otherOwner, `oth-org-${suffix}`, 'Elsewhere');

  const admin = await inviteAndAccept(orgId, owner, 'admin', { proposedRole: 'ADMIN' });
  const librarian = await inviteAndAccept(orgId, owner, 'librarian', {
    proposedRole: 'LIBRARIAN',
    targetLibraryId: lib1,
  });

  const approveReader = async (label: string, libraryId: string) => {
    const reader = await register(label);
    const req = await api()
      .post(`/api/v1/libraries/${libraryId}/access-requests`)
      .set(auth(reader))
      .send({ notes: 'test' })
      .expect(201);
    await api()
      .post(libPath(orgId, libraryId, `/access-requests/${req.body.requestId}/approve`))
      .set(auth(owner))
      .send({})
      .expect(200);
    return reader;
  };
  const readerA = await approveReader('readera', lib1);
  const readerB = await approveReader('readerb', lib1);

  const seedDemo = async (libraryId: string) => {
    await api().post(libPath(orgId, libraryId, '/catalog/seed')).set(auth(owner)).expect(200);
  };

  const teardown = async () => {
    const tenantDbs: string[] = [];
    for (const id of createdOrgIds) {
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
    for (const id of createdOrgIds) {
      for (const table of ['libraries_directory', 'control_plane_audit_logs', 'org_invitations', 'organizations']) {
        await controlPlane.query(`DELETE FROM "${table}" WHERE "organization_id" = $1`, [id]).catch(() => undefined);
      }
    }
    for (const id of createdUserIds) {
      await controlPlane.query(`DELETE FROM "users" WHERE "user_id" = $1`, [id]).catch(() => undefined);
    }
    await app.close();
  };

  return {
    app, api, auth, libPath, register, seedDemo, teardown,
    owner, admin, librarian, readerA, readerB, otherOwner,
    orgId, lib1, lib2, otherOrgId, otherLib,
  };
}
