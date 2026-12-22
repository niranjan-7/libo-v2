import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { UserEntity } from '../src/database/control-plane/entities/user.entity';
import { OrganizationEntity } from '../src/database/control-plane/entities/organization.entity';
import { OrgMembershipEntity } from '../src/database/control-plane/entities/org-membership.entity';
import { OrgInvitationEntity } from '../src/database/control-plane/entities/org-invitation.entity';
import { TenantDatabaseRegistryEntity } from '../src/database/control-plane/entities/tenant-registry.entity';
import { ControlPlaneAuditLogEntity } from '../src/database/control-plane/entities/control-plane-audit.entity';
import { InitialControlPlane1700000000000 } from '../src/database/control-plane/migrations/1700000000000-InitialControlPlane';
import { AddUserDisplayName1700000000002 } from '../src/database/control-plane/migrations/1700000000002-AddUserDisplayName';
import { TenantDatabaseRegistryService } from '../src/modules/control-plane/tenant-database-registry.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { OrganizationsService } from '../src/modules/organizations/organizations.service';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { AlsoBorrowedService, score } from '../src/modules/catalog/also-borrowed.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

describe('Readers also borrowed', () => {
  let controlPlaneDs: DataSource;
  let connectionService: TenantConnectionService;
  let service: AlsoBorrowedService;

  let orgId: string;
  let libraryId: string;
  let staffUserId: string;
  let provisionedDbName = '';
  const readers: string[] = []; // r1..r4 borrow books, r5 has never borrowed anything
  // target X, then A (4 shared readers, rated 1 star), B (3, rated 5), C (2), D (3, but over a year ago)
  const books: Record<'X' | 'A' | 'B' | 'C' | 'D', string> = {} as any;

  const tenant = () => connectionService.getTenantConnection(orgId);

  const lend = async (reader: string, bookId: string, daysAgo = 30) => {
    const [copy] = await (await tenant()).query(
      `SELECT c.copy_id FROM "book_copies" c JOIN "book_editions" e ON e.edition_id = c.edition_id
       WHERE e.book_id = $1 AND c.library_id = $2 LIMIT 1`,
      [bookId, libraryId],
    );
    await (await tenant()).query(
      `INSERT INTO "loans" ("library_id", "copy_id", "reader_user_id", "checked_out_by_user_id",
         "checked_out_at", "due_at", "returned_at", "status")
       VALUES ($1, $2, $3, $4, NOW() - make_interval(days => $5), NOW() - make_interval(days => $5 - 14),
         NOW() - make_interval(days => $5 - 10), 'RETURNED')`,
      [libraryId, copy.copy_id, reader, staffUserId, daysAgo],
    );
  };
  const rate = async (reader: string, bookId: string, rating: number) =>
    (await tenant()).query(
      `INSERT INTO "reviews" ("user_id", "book_id", "rating", "title", "body") VALUES ($1, $2, $3, 'Review', 'Text')`,
      [reader, bookId, rating],
    );
  const titles = async (viewer: string, bookId = books.X) =>
    (await service.getAlsoBorrowed(orgId, libraryId, bookId, viewer)).map((b) => b.bookId);

  beforeAll(async () => {
    const configService = new ConfigService({
      CONTROL_PLANE_DB_HOST: process.env.CONTROL_PLANE_DB_HOST || '127.0.0.1',
      CONTROL_PLANE_DB_PORT: Number(process.env.CONTROL_PLANE_DB_PORT || 5432),
      CONTROL_PLANE_DB_USER: process.env.CONTROL_PLANE_DB_USER || 'postgres',
      CONTROL_PLANE_DB_PASSWORD: process.env.CONTROL_PLANE_DB_PASSWORD || 'postgres',
      CONTROL_PLANE_DB_NAME: process.env.CONTROL_PLANE_DB_NAME || 'control_plane_db',
      TENANT_DB_HOST: process.env.TENANT_DB_HOST || '127.0.0.1',
      TENANT_DB_PORT: Number(process.env.TENANT_DB_PORT || 5432),
      TENANT_DB_USER: process.env.TENANT_DB_USER || 'postgres',
      TENANT_DB_PASSWORD: process.env.TENANT_DB_PASSWORD || 'postgres',
      JWT_SECRET: 'test_jwt_secret_key_minimum_32_characters_for_unit_tests',
    });
    controlPlaneDs = new DataSource({
      type: 'postgres',
      host: configService.get<string>('CONTROL_PLANE_DB_HOST'),
      port: configService.get<number>('CONTROL_PLANE_DB_PORT'),
      username: configService.get<string>('CONTROL_PLANE_DB_USER'),
      password: configService.get<string>('CONTROL_PLANE_DB_PASSWORD'),
      database: configService.get<string>('CONTROL_PLANE_DB_NAME'),
      entities: [
        UserEntity,
        OrganizationEntity,
        OrgMembershipEntity,
        OrgInvitationEntity,
        TenantDatabaseRegistryEntity,
        ControlPlaneAuditLogEntity,
      ],
      migrations: [InitialControlPlane1700000000000, AddUserDisplayName1700000000002],
      synchronize: false,
      logging: false,
    });
    await controlPlaneDs.initialize();

    const userRepo = controlPlaneDs.getRepository(UserEntity);
    const membershipRepo = controlPlaneDs.getRepository(OrgMembershipEntity);
    const registryRepo = controlPlaneDs.getRepository(TenantDatabaseRegistryEntity);
    const registryService = new TenantDatabaseRegistryService(registryRepo, controlPlaneDs, configService);
    connectionService = new TenantConnectionService(configService, registryService);
    const authService = new AuthService(userRepo, membershipRepo, configService);
    const orgsService = new OrganizationsService(
      controlPlaneDs.getRepository(OrganizationEntity),
      membershipRepo,
      controlPlaneDs.getRepository(OrgInvitationEntity),
      userRepo,
      controlPlaneDs.getRepository(ControlPlaneAuditLogEntity),
      registryService,
      connectionService,
    );
    service = new AlsoBorrowedService(connectionService);

    const stamp = Date.now();
    const register = async (who: string) =>
      (
        await authService.register({
          email: `alsoborrowed-${who}-${stamp}@library.test`,
          password: 'SecurePassword123!',
          displayName: who,
        })
      ).user.userId;
    staffUserId = await register('staff');
    for (let i = 1; i <= 5; i++) readers.push(await register(`reader${i}`));

    orgId = (await orgsService.createOrganization(staffUserId, { name: 'Also Borrowed', slug: `also-${stamp}` }))
      .organization.organizationId;
    provisionedDbName = (await registryRepo.findOne({ where: { organization_id: orgId } }))?.database_name || '';
    libraryId = (await orgsService.createLibrary(orgId, staffUserId, { name: 'Branch', slug: 'branch' })).libraryId;
    await new CatalogService(connectionService).seedLibrary(orgId, libraryId);

    const rows = await (await tenant()).query(`SELECT "book_id" FROM "books" ORDER BY "title" LIMIT 5`);
    (['X', 'A', 'B', 'C', 'D'] as const).forEach((k, i) => (books[k] = rows[i].book_id));

    const [r1, r2, r3, r4] = readers;
    for (const r of [r1, r2, r3, r4]) {
      await lend(r, books.X);
      await lend(r, books.A);
      await rate(r, books.A, 1);
    }
    for (const r of [r1, r2, r3]) {
      await lend(r, books.B);
      await rate(r, books.B, 5);
      await lend(r, books.D, 400);
    }
    for (const r of [r1, r2]) await lend(r, books.C);
  }, 60000);

  afterAll(async () => {
    try {
      await connectionService?.onApplicationShutdown();
      if (provisionedDbName) {
        await controlPlaneDs.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [provisionedDbName],
        );
        await controlPlaneDs.query(`DROP DATABASE IF EXISTS "${provisionedDbName}"`);
      }
      if (orgId) {
        await controlPlaneDs.query(`DELETE FROM "tenant_database_registry" WHERE organization_id = $1`, [orgId]);
        await controlPlaneDs.query(`DELETE FROM "org_memberships" WHERE organization_id = $1`, [orgId]);
        await controlPlaneDs.query(`DELETE FROM "organizations" WHERE organization_id = $1`, [orgId]);
      }
      if (controlPlaneDs?.isInitialized) {
        await controlPlaneDs.query(`DELETE FROM "users" WHERE email ~ '^alsoborrowed-(staff|reader[0-9])-[0-9]+@library\\.test$'`);
        await controlPlaneDs.destroy();
      }
    } catch {
      // best-effort test cleanup
    }
  });

  it('weights shared readers by their ratings', () => {
    expect(score(4, null)).toBe(4);
    expect(score(4, 1)).toBeCloseTo(3.2);
    expect(score(3, 5)).toBeCloseTo(3.6);
    expect(score(3, null, 2)).toBe(4);
  });

  it('suggests books shared by at least 3 readers in the last year, best-rated first', async () => {
    // B (3 readers, 5 stars) outranks A (4 readers, 1 star). C has only 2 shared readers
    // and D's loans are over a year old, so neither appears; nor does the book itself.
    expect(await titles(readers[4])).toEqual([books.B, books.A]);

    const [first] = await service.getAlsoBorrowed(orgId, libraryId, books.X, readers[4]);
    expect(first.title).toBeTruthy();
    expect(first.totalCopies).toBeGreaterThan(0);
    expect(first.availableCopies).toBeLessThanOrEqual(first.totalCopies);
  });

  it("leaves out books the viewer has already borrowed", async () => {
    // reader 4 borrowed A but not B.
    expect(await titles(readers[3])).toEqual([books.B]);
    // readers 1-3 borrowed both.
    expect(await titles(readers[0])).toEqual([]);
  });

  it('leaves out books whose copies have all been withdrawn, without waiting for the cache', async () => {
    await (await tenant()).query(
      `UPDATE "book_copies" SET "status" = 'WITHDRAWN'
       WHERE "library_id" = $1 AND "edition_id" IN (SELECT "edition_id" FROM "book_editions" WHERE "book_id" = $2)`,
      [libraryId, books.B],
    );
    expect(await titles(readers[4])).toEqual([books.A]);
  });

  it('returns nothing for a book nobody has borrowed', async () => {
    const [unborrowed] = await (await tenant()).query(
      `SELECT "book_id" FROM "books" WHERE "book_id" <> ALL($1) LIMIT 1`,
      [Object.values(books)],
    );
    expect(await titles(readers[4], unborrowed.book_id)).toEqual([]);
  });
});
