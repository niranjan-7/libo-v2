import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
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
import { CatalogImportService } from '../src/modules/catalog/catalog-import.service';
import { BookLookupService } from '../src/modules/catalog/book-lookup.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { CirculationServices, createCirculationServices } from './helpers/circulation';
import { ReportsService } from '../src/modules/reports/reports.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

/** Splits the CSV the reports return (no quoted line breaks in these fixtures). */
const csvLines = (csv: string) => csv.replace(/^\uFEFF/, '').trim().split('\r\n');

describe('Catalog import, covers and CSV reports (integration)', () => {
  let controlPlaneDs: DataSource;
  let connectionService: TenantConnectionService;
  let catalogService: CatalogService;
  let importService: CatalogImportService;
  let lookup: BookLookupService;
  let reports: ReportsService;
  let circulation: CirculationServices;

  let staffUserId: string;
  let readerUserId: string;
  let orgId: string;
  let libraryId: string;
  let dbName = '';
  const stamp = Date.now();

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
      // Tests never call Open Library; the lookup is stubbed per test where needed.
      BOOK_LOOKUP_ENABLED: 'false',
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

    const registryRepo = controlPlaneDs.getRepository(TenantDatabaseRegistryEntity);
    const registryService = new TenantDatabaseRegistryService(registryRepo, controlPlaneDs, configService);
    connectionService = new TenantConnectionService(configService, registryService);
    const authService = new AuthService(
      controlPlaneDs.getRepository(UserEntity),
      controlPlaneDs.getRepository(OrgMembershipEntity),
      configService,
    );
    const orgsService = new OrganizationsService(
      controlPlaneDs.getRepository(OrganizationEntity),
      controlPlaneDs.getRepository(OrgMembershipEntity),
      controlPlaneDs.getRepository(OrgInvitationEntity),
      controlPlaneDs.getRepository(UserEntity),
      controlPlaneDs.getRepository(ControlPlaneAuditLogEntity),
      registryService,
      connectionService,
    );
    catalogService = new CatalogService(connectionService);
    lookup = new BookLookupService(configService);
    importService = new CatalogImportService(connectionService, lookup, new AuditService(connectionService));
    reports = new ReportsService(connectionService);
    circulation = createCirculationServices(connectionService);

    staffUserId = (
      await authService.register({ email: `import-staff-${stamp}@library.test`, password: 'SecurePassword123!', displayName: 'Import Staff' })
    ).user.userId;
    readerUserId = (
      await authService.register({ email: `import-reader-${stamp}@library.test`, password: 'SecurePassword123!', displayName: 'Import Reader' })
    ).user.userId;

    const org = await orgsService.createOrganization(staffUserId, { name: 'Import Test Network', slug: `import-test-${stamp}` });
    orgId = org.organization.organizationId;
    dbName = (await registryRepo.findOne({ where: { organization_id: orgId } }))?.database_name || '';
    libraryId = (await orgsService.createLibrary(orgId, staffUserId, { name: 'Import Branch', slug: 'import-branch' })).libraryId;

    // The demo seed gives the library shelves (F1-RA-S1 ...) and CP-xxxxx copies to number after.
    await catalogService.seedLibrary(orgId, libraryId);

    const tenantDs = await connectionService.getTenantConnection(orgId);
    await tenantDs.query(
      `INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status") VALUES ($1, $2, 'READER', 'ACTIVE')`,
      [libraryId, readerUserId],
    );
    await tenantDs.query(`INSERT INTO "reader_profiles" ("user_id", "display_name") VALUES ($1, '=Reader, "Quoted"')`, [readerUserId]);
  }, 60000);

  afterAll(async () => {
    try {
      await connectionService?.onApplicationShutdown();
      if (dbName) {
        await controlPlaneDs.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        );
        await controlPlaneDs.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      }
      if (orgId) {
        await controlPlaneDs.query(`DELETE FROM "tenant_database_registry" WHERE organization_id = $1`, [orgId]);
        await controlPlaneDs.query(`DELETE FROM "org_memberships" WHERE organization_id = $1`, [orgId]);
        await controlPlaneDs.query(`DELETE FROM "organizations" WHERE organization_id = $1`, [orgId]);
      }
      await controlPlaneDs.query(`DELETE FROM "users" WHERE user_id = ANY($1)`, [[staffUserId, readerUserId].filter(Boolean)]);
      await controlPlaneDs.destroy();
    } catch {
      // best-effort cleanup
    }
  });

  describe('importBooks', () => {
    it('creates new books with copies, adds copies for a known ISBN, and reports bad rows on their own', async () => {
      const before = await catalogService.getInventory(orgId, libraryId, { limit: 1 });
      const res = await importService.importBooks(orgId, libraryId, staffUserId, {
        findCovers: false,
        rows: [
          {
            isbn: '978-0-14-118776-1',
            title: 'Animal Farm',
            authors: ['George Orwell'],
            category: 'Political Satire',
            publisher: 'Penguin',
            publicationYear: 1945,
            copies: 2,
            shelfCode: 'f1-ra-s2',
          },
          { title: 'No ISBN Book', authors: ['First Author', 'Second Author'], copies: 1 },
          { title: 'Bad shelf', authors: [], copies: 1, shelfCode: 'NOPE-1' },
          { isbn: '12345', title: 'Bad ISBN', authors: [], copies: 1 },
          // Same ISBN typed differently: only copies are added.
          { isbn: '9780141187761', title: 'Animal Farm (again)', authors: [], copies: 3 },
        ],
      });

      expect(res.created).toBe(2);
      expect(res.failed).toBe(2);
      expect(res.copiesAdded).toBe(6);
      expect(res.results.map((r) => r.status)).toEqual(['created', 'created', 'error', 'error', 'copies_added']);
      expect(res.results[2].message).toMatch(/no shelf "NOPE-1"/);
      expect(res.results[3].message).toMatch(/not a valid ISBN/);
      expect(res.results[4].bookId).toBe(res.results[0].bookId);

      // Barcodes continue after the seeded CP-xxxxx copies, with no gaps or repeats.
      const barcodes = res.results.flatMap((r) => r.barcodes);
      expect(new Set(barcodes).size).toBe(6);
      const numbers = barcodes.map((b) => Number(b.slice(3))).sort((a, b) => a - b);
      expect(numbers[5] - numbers[0]).toBe(5);

      const after = await catalogService.getInventory(orgId, libraryId, { limit: 1 });
      expect(after.total).toBe(before.total + 6);

      const book = await catalogService.getBookDetails(orgId, libraryId, res.results[0].bookId!);
      expect(book.title).toBe('Animal Farm');
      expect(book.authors.map((a) => a.name)).toEqual(['George Orwell']);
      expect(book.categories.map((c) => c.name)).toEqual(['Political Satire']);
      expect(book.totalCopies).toBe(5);

      const second = await catalogService.getBookDetails(orgId, libraryId, res.results[1].bookId!);
      expect(second.authors.map((a) => a.name).sort()).toEqual(['First Author', 'Second Author']);
    });

    it('reuses an existing author and genre instead of duplicating them', async () => {
      const tenantDs = await connectionService.getTenantConnection(orgId);
      const count = async () => (await tenantDs.query(`SELECT COUNT(*)::int AS n FROM "authors" WHERE LOWER(name) = 'george orwell'`))[0].n;
      const authorsBefore = await count();
      await importService.importBooks(orgId, libraryId, staffUserId, {
        findCovers: false,
        rows: [{ title: 'Nineteen Eighty-Four', authors: ['george orwell'], category: 'political satire', copies: 1 }],
      });
      expect(await count()).toBe(authorsBefore);
      const genres = await tenantDs.query(`SELECT COUNT(*)::int AS n FROM "categories" WHERE LOWER(name) = 'political satire'`);
      expect(genres[0].n).toBe(1);
    });

    it('records the import in the audit log', async () => {
      const tenantDs = await connectionService.getTenantConnection(orgId);
      const [row] = await tenantDs.query(
        `SELECT "new_value" FROM "system_audit_logs" WHERE "action" = 'IMPORT_CATALOG' ORDER BY "created_at" LIMIT 1`,
      );
      expect(row.new_value).toMatchObject({ created: 2, copiesAdded: 6, failed: 2 });
    });
  });

  describe('covers', () => {
    afterEach(() => jest.restoreAllMocks());

    it('marks a cover Open Library does not have, and retries one it could not check', async () => {
      const tenantDs = await connectionService.getTenantConnection(orgId);
      await tenantDs.query(`UPDATE "books" SET "cover_url" = NULL`);
      jest.spyOn(lookup, 'enabled', 'get').mockReturnValue(true);
      const find = jest.spyOn(lookup, 'findCover').mockImplementation(async (_isbn, title) => {
        if (title === 'Animal Farm') return 'https://covers.openlibrary.org/b/id/1-M.jpg';
        if (title === 'No ISBN Book') return undefined; // lookup failed
        return null; // checked, none
      });

      const first = await importService.refreshCovers(orgId, libraryId);
      expect(first.found).toBe(1);
      expect(find).toHaveBeenCalledWith('978-0-14-118776-1', 'Animal Farm', 'George Orwell');
      const covers = await tenantDs.query(`SELECT "title", "cover_url" FROM "books" ORDER BY "title"`);
      const byTitle = Object.fromEntries(covers.map((c: any) => [c.title, c.cover_url]));
      expect(byTitle['Animal Farm']).toBe('https://covers.openlibrary.org/b/id/1-M.jpg');
      expect(byTitle['No ISBN Book']).toBeNull(); // will be tried again
      expect(byTitle['Dune']).toBe(''); // checked: not tried again

      find.mockClear();
      const second = await importService.refreshCovers(orgId, libraryId);
      expect(second.checked).toBe(1);
      expect(find).toHaveBeenCalledTimes(1);

      // The catalog never hands the "no cover" marker to the web app.
      const search = await catalogService.searchCatalog(orgId, libraryId, { search: 'Dune' });
      expect(search.items[0].coverUrl).toBeUndefined();
    });

    it('changes nothing when lookups are turned off', async () => {
      const tenantDs = await connectionService.getTenantConnection(orgId);
      await tenantDs.query(`UPDATE "books" SET "cover_url" = NULL WHERE "title" = 'Dune'`);
      const res = await importService.refreshCovers(orgId, libraryId);
      expect(res.found).toBe(0);
      const [dune] = await tenantDs.query(`SELECT "cover_url" FROM "books" WHERE "title" = 'Dune'`);
      expect(dune.cover_url).toBeNull();
    });
  });

  describe('reports', () => {
    beforeAll(async () => {
      await circulation.loans.checkout(orgId, libraryId, staffUserId, { barcode: 'CP-00121', readerUserId });
    });

    it('exports loan history with borrower, card number and a safe name', async () => {
      const lines = csvLines(await reports.build(orgId, libraryId, 'loans', {}));
      expect(lines[0]).toBe('Title,Barcode,Borrower,Card number,Checked out,Due,Returned,Status,Days late,Renewals,Loan ID');
      expect(lines).toHaveLength(2);
      // The name starts with "=", so it is defused, and its comma and quotes are quoted.
      expect(lines[1]).toContain(`"'=Reader, ""Quoted"""`);
      expect(lines[1]).toMatch(/^Educated,CP-00121,/);
      expect(lines[1]).toMatch(/,ACTIVE,0,0,/);
    });

    it('filters dated reports by day, and rejects a bad range', async () => {
      const empty = csvLines(await reports.build(orgId, libraryId, 'loans', { from: '2001-01-01', to: '2001-12-31' }));
      expect(empty).toHaveLength(1);
      await expect(reports.build(orgId, libraryId, 'loans', { from: '2026-02-30x' })).rejects.toThrow(BadRequestException);
      await expect(reports.build(orgId, libraryId, 'fines', { from: '2026-05-01', to: '2026-04-01' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('exports inventory and members', async () => {
      const inventory = csvLines(await reports.build(orgId, libraryId, 'inventory', {}));
      expect(inventory[0]).toMatch(/^Barcode,Title,Authors,Genres,ISBN/);
      const educated = inventory.find((l) => l.startsWith('CP-00121,'))!;
      expect(educated).toContain('LOANED');
      expect(educated).toContain('=Reader'); // who has it now

      const members = csvLines(await reports.build(orgId, libraryId, 'members', {}));
      expect(members[0]).toBe(
        'Name,Role,Status,Card number,Joined,Books out,Overdue,Loans all time,Fines owed,Wallet balance,User ID',
      );
      const reader = members.find((l) => l.includes(readerUserId))!;
      expect(reader).toMatch(/,READER,ACTIVE,[0-9A-Z]{5}-[0-9A-Z]{5},/);
      expect(reader).toMatch(/,1,0,1,0,,/);
    });
  });
});
