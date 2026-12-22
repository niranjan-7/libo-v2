import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { NotificationChannel } from '@library/contracts';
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
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { OutgoingNotification } from '../src/modules/notifications/notification-sender';
import { CirculationServices, createCirculationServices } from './helpers/circulation';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 12:00 in the library's default time zone (Asia/Kolkata, UTC+5:30).
const NOON_IST = new Date('2026-03-10T06:30:00.000Z');

describe('Due-date reminders', () => {
  let controlPlaneDs: DataSource;
  let connectionService: TenantConnectionService;
  let notificationsService: NotificationsService;
  let circulation: CirculationServices;

  let orgId: string;
  let libraryId: string;
  let readerA: string;
  let readerB: string;
  let provisionedDbName = '';
  const loanIds: string[] = [];

  const tenant = () => connectionService.getTenantConnection(orgId);
  const setDue = async (loanId: string, dueAt: Date) =>
    (await tenant()).query(`UPDATE "loans" SET "due_at" = $1 WHERE "loan_id" = $2`, [dueAt.toISOString(), loanId]);
  const reminders = async (userId: string) =>
    (await tenant()).query(
      `SELECT * FROM "notifications" WHERE "user_id" = $1 AND "event_type" IN ('LOAN_DUE_SOON', 'LOAN_OVERDUE_REMINDER')
       ORDER BY "created_at"`,
      [userId],
    );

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
    notificationsService = new NotificationsService(connectionService);
    circulation = createCirculationServices(connectionService, notificationsService);

    const stamp = Date.now();
    const register = (who: string, name: string) =>
      authService.register({ email: `reminder-${who}-${stamp}@library.test`, password: 'SecurePassword123!', displayName: name });
    const staffUserId = (await register('staff', 'Desk Staff')).user.userId;
    readerA = (await register('readera', 'Reader A')).user.userId;
    readerB = (await register('readerb', 'Reader B')).user.userId;

    orgId = (await orgsService.createOrganization(staffUserId, { name: 'Reminder Testing', slug: `reminders-${stamp}` }))
      .organization.organizationId;
    provisionedDbName = (await registryRepo.findOne({ where: { organization_id: orgId } }))?.database_name || '';
    libraryId = (await orgsService.createLibrary(orgId, staffUserId, { name: 'Reminder Branch', slug: 'reminder-branch' }))
      .libraryId;
    await new CatalogService(connectionService).seedLibrary(orgId, libraryId);

    const copies = await (await tenant()).query(
      `SELECT "barcode" FROM "book_copies" WHERE "library_id" = $1 AND "status" = 'AVAILABLE' ORDER BY "barcode" LIMIT 3`,
      [libraryId],
    );
    for (const [i, reader] of [readerA, readerA, readerB].entries()) {
      const loan = await circulation.loans.checkout(orgId, libraryId, staffUserId, {
        barcode: copies[i].barcode,
        readerUserId: reader,
      });
      loanIds.push(loan.loanId);
    }
    // A's first book is due in 30 hours, A's second was due 3 days ago, B's is due in 5 days.
    await setDue(loanIds[0], new Date(NOON_IST.getTime() + 30 * HOUR));
    await setDue(loanIds[1], new Date(NOON_IST.getTime() - 3 * DAY - HOUR));
    await setDue(loanIds[2], new Date(NOON_IST.getTime() + 5 * DAY));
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
        await controlPlaneDs.query(`DELETE FROM "users" WHERE email ~ '^reminder-(staff|readera|readerb)-[0-9]+@library\\.test$'`);
        await controlPlaneDs.destroy();
      }
    } catch {
      // best-effort test cleanup
    }
  });

  it('stays quiet at night on scheduled runs', async () => {
    const lateEvening = new Date('2026-03-10T17:00:00.000Z'); // 22:30 in Kolkata
    const result = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: lateEvening });
    expect(result).toEqual({ dueSoonSent: 0, overdueSent: 0, quietHours: true });
    expect(await reminders(readerA)).toHaveLength(0);
  });

  it('sends one due-soon and one overdue reminder, in-app and by email', async () => {
    const result = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: NOON_IST });
    expect(result).toEqual({ dueSoonSent: 1, overdueSent: 1, quietHours: false });

    const mine = await reminders(readerA);
    const dueSoon = mine.find((n: any) => n.event_type === 'LOAN_DUE_SOON');
    const overdue = mine.find((n: any) => n.event_type === 'LOAN_OVERDUE_REMINDER');
    expect(dueSoon.title).toMatch(/^Due soon: /);
    expect(dueSoon.body).toContain('11 Mar 2026'); // 18:00 on 11 March in Kolkata, 30 hours after noon on the 10th
    expect(overdue.title).toMatch(/^Overdue: /);
    expect(overdue.body).toContain('3 days overdue');
    expect(overdue.body).toContain('₹10');

    const channels = await (await tenant()).query(
      `SELECT "channel", "status" FROM "notification_deliveries" WHERE "notification_id" = $1 ORDER BY "channel"`,
      [dueSoon.notification_id],
    );
    expect(channels).toEqual([
      { channel: 'EMAIL', status: 'PENDING' },
      { channel: 'IN_APP', status: 'SENT' },
    ]);
    // B's book isn't due for 5 days yet.
    expect(await reminders(readerB)).toHaveLength(0);
  });

  it('never repeats a reminder when the job runs again', async () => {
    const again = await circulation.reminders.sendDueDateReminders(orgId, libraryId, {
      now: new Date(NOON_IST.getTime() + 2 * HOUR),
    });
    expect(again).toEqual({ dueSoonSent: 0, overdueSent: 0, quietHours: false });
    expect(await reminders(readerA)).toHaveLength(2);
  });

  it('sends a fresh due-soon reminder after a renewal moves the due date', async () => {
    await setDue(loanIds[0], new Date(NOON_IST.getTime() + 40 * HOUR));
    const result = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: NOON_IST });
    expect(result.dueSoonSent).toBe(1);
  });

  it('skips readers who switched reminders off, and resumes when they switch back on', async () => {
    expect(await notificationsService.getPreferences(orgId, readerB)).toEqual({ dueDateReminders: true, wishlistAlerts: true });
    await notificationsService.updatePreferences(orgId, readerB, { dueDateReminders: false });
    expect(await notificationsService.getPreferences(orgId, readerB)).toEqual({ dueDateReminders: false, wishlistAlerts: true });

    await setDue(loanIds[2], new Date(NOON_IST.getTime() + 20 * HOUR));
    const off = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: NOON_IST });
    expect(off.dueSoonSent).toBe(0);
    expect(await reminders(readerB)).toHaveLength(0);

    // An empty update keeps the current choice.
    expect(await notificationsService.updatePreferences(orgId, readerB, {})).toEqual({ dueDateReminders: false, wishlistAlerts: true });
    await notificationsService.updatePreferences(orgId, readerB, { dueDateReminders: true });
    const on = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: NOON_IST });
    expect(on.dueSoonSent).toBe(1);
  });

  it('repeats overdue reminders weekly and stops after 8 weeks', async () => {
    const weekLater = new Date(NOON_IST.getTime() + 7 * DAY);
    const result = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: weekLater });
    // A's second book enters its second overdue week; the other two are now overdue for the first time.
    expect(result).toEqual({ dueSoonSent: 0, overdueSent: 3, quietHours: false });
    const keys = (await reminders(readerA)).map((n: any) => n.dedupe_key);
    expect(keys).toContain(`loan-reminder-overdue:${loanIds[1]}:w0`);
    expect(keys).toContain(`loan-reminder-overdue:${loanIds[1]}:w1`);

    const muchLater = new Date(NOON_IST.getTime() + 70 * DAY);
    const stopped = await circulation.reminders.sendDueDateReminders(orgId, libraryId, { now: muchLater });
    expect(stopped).toEqual({ dueSoonSent: 0, overdueSent: 0, quietHours: false });
  });

  it('hands email to the sender, and records a failure when the sender throws', async () => {
    const sent: OutgoingNotification[] = [];
    const recording = new NotificationsService(connectionService, { send: async (m) => void sent.push(m) });
    const ok = await recording.processDeliveries(orgId);
    expect(ok.sentCount).toBeGreaterThan(0);
    expect(sent.every((m) => m.channel === NotificationChannel.EMAIL)).toBe(true);
    expect(sent.some((m) => m.eventType === 'LOAN_OVERDUE_REMINDER' && m.userId === readerA && m.body.length > 0)).toBe(
      true,
    );

    await circulation.reminders.sendDueDateReminders(orgId, libraryId, {
      now: new Date(NOON_IST.getTime() + 14 * DAY),
    });
    const failing = new NotificationsService(connectionService, {
      send: async () => {
        throw new Error('provider unavailable');
      },
    });
    const bad = await failing.processDeliveries(orgId);
    expect(bad.failedCount).toBeGreaterThan(0);
    const failed = await (await tenant()).query(
      `SELECT "error_message", "attempt_count" FROM "notification_deliveries" WHERE "status" = 'FAILED'`,
    );
    expect(failed[0]).toEqual({ error_message: 'provider unavailable', attempt_count: 1 });
  });
});
