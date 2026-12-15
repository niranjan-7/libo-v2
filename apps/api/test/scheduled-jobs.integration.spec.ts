/**
 * Scheduled background jobs: the scheduler sweeps every library, charges
 * overdue fines once per day, expires stale pickups, skips work another
 * instance is already doing, and demo data is only loaded on request.
 */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';
import { JobsSchedulerService } from '../src/modules/jobs/jobs-scheduler.service';
import { BackgroundJobsService } from '../src/modules/jobs/background-jobs.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

describe('Scheduled background jobs', () => {
  let fx: HttpFixture;
  let scheduler: JobsSchedulerService;
  let tenant: DataSource;
  let loanId: string;
  let reservationId: string;

  beforeAll(async () => {
    fx = await createHttpFixture('jobs');
    scheduler = fx.app.get(JobsSchedulerService);
    tenant = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    const { api, auth, libPath, orgId, lib1, owner, readerA, readerB } = fx;

    // A brand-new library stays empty until someone asks for demo data
    const empty = await api().get(libPath(orgId, lib1, '/catalog')).set(auth(owner)).expect(200);
    expect(empty.body.total).toBe(0);
    await fx.seedDemo(lib1);

    const inv = await api().get(libPath(orgId, lib1, '/inventory')).query({ status: 'AVAILABLE' }).set(auth(owner)).expect(200);
    const copies: Array<{ barcode: string; editionId: string }> = inv.body.items;
    const loanCopy = copies[0];
    const holdCopy = copies.find((c) => c.editionId !== loanCopy.editionId)!;

    // Reader A's loan, made 3 days overdue
    loanId = (
      await api()
        .post(libPath(orgId, lib1, '/circulation/checkout'))
        .set(auth(owner))
        .send({ barcode: loanCopy.barcode, readerUserId: readerA.userId })
        .expect(201)
    ).body.loanId;
    await tenant.query(`UPDATE "loans" SET "due_at" = NOW() - INTERVAL '3 days 2 hours' WHERE "loan_id" = $1`, [loanId]);

    // Reader B's hold, ready for pickup but past its deadline
    reservationId = (
      await api()
        .post(libPath(orgId, lib1, '/circulation/reservations'))
        .set(auth(readerB))
        .send({ editionId: holdCopy.editionId })
        .expect(201)
    ).body.reservationId;
    await api()
      .post(libPath(orgId, lib1, `/circulation/reservations/${reservationId}/ready-for-pickup`))
      .set(auth(owner))
      .send({})
      .expect(201);
    await tenant.query(
      `UPDATE "reservations" SET "pickup_deadline_at" = NOW() - INTERVAL '1 hour' WHERE "reservation_id" = $1`,
      [reservationId],
    );
  }, 180000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  const fineCount = async () =>
    Number(
      (await tenant.query(`SELECT COUNT(*) AS n FROM "fines" WHERE "loan_id" = $1 AND "fine_type" = 'OVERDUE_DAILY'`, [loanId]))[0].n,
    );

  it('is switched off in tests, so cron ticks do nothing', () => {
    expect(scheduler.enabled).toBe(false);
  });

  it('charges each overdue day once, however often the sweep runs', async () => {
    const first = await scheduler.sweepAllLibraries('OVERDUE_FINE_SWEEP', [fx.orgId]);
    // Both libraries of the organization are swept
    expect(first).toMatchObject({ ran: 2, skippedBusy: 0, failed: 0 });
    expect(await fineCount()).toBe(3);

    await scheduler.sweepAllLibraries('OVERDUE_FINE_SWEEP', [fx.orgId]);
    await scheduler.sweepAllLibraries('OVERDUE_FINE_SWEEP', [fx.orgId]);
    expect(await fineCount()).toBe(3);
  });

  it('expires pickups past their deadline', async () => {
    const summary = await scheduler.sweepAllLibraries('HOLD_EXPIRY_SWEEP', [fx.orgId]);
    expect(summary.failed).toBe(0);
    const [row] = await tenant.query(`SELECT "status" FROM "reservations" WHERE "reservation_id" = $1`, [reservationId]);
    expect(row.status).toBe('EXPIRED');
  });

  it('skips a library whose job is already running elsewhere, without failing', async () => {
    const other = tenant.createQueryRunner();
    await other.connect();
    const key = BackgroundJobsService.lockKey('OVERDUE_FINE_SWEEP', fx.lib1);
    try {
      await other.query(`SELECT pg_advisory_lock(hashtext($1))`, [key]);
      const summary = await scheduler.sweepAllLibraries('OVERDUE_FINE_SWEEP', [fx.orgId]);
      expect(summary).toMatchObject({ ran: 1, skippedBusy: 1, failed: 0 });
    } finally {
      await other.query(`SELECT pg_advisory_unlock(hashtext($1))`, [key]);
      await other.release();
    }
  });

  it('runs notification delivery once per organization', async () => {
    const summary = await scheduler.sweepAllOrganizations([fx.orgId]);
    expect(summary).toMatchObject({ jobName: 'NOTIFICATION_DELIVERY_SWEEP', ran: 1, failed: 0 });
  });

  it('only sweeps the organizations it is asked to', async () => {
    const summary = await scheduler.sweepAllOrganizations([fx.otherOrgId]);
    expect(summary.ran).toBe(1);
    const none = await scheduler.sweepAllOrganizations(['00000000-0000-4000-8000-000000000000']);
    expect(none.ran).toBe(0);
  });

  it('keeps the manual job endpoint working, and refuses it while the job is running', async () => {
    const { api, auth, libPath, orgId, lib1, owner } = fx;
    const other = tenant.createQueryRunner();
    await other.connect();
    const key = BackgroundJobsService.lockKey('HOLD_EXPIRY_SWEEP', lib1);
    try {
      await other.query(`SELECT pg_advisory_lock(hashtext($1))`, [key]);
      await api().post(libPath(orgId, lib1, '/jobs/run-hold-expiries')).set(auth(owner)).expect(409);
    } finally {
      await other.query(`SELECT pg_advisory_unlock(hashtext($1))`, [key]);
      await other.release();
    }
    const ok = await api().post(libPath(orgId, lib1, '/jobs/run-hold-expiries')).set(auth(owner)).expect(200);
    expect(ok.body.success).toBe(true);
  });
});
