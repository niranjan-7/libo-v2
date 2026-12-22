import {
  Injectable,
  Logger,
  ConflictException,
} from '@nestjs/common';
import { FinesService } from '../fines/fines.service';
import { ReservationsService } from '../circulation/reservations.service';
import { LoanRemindersService } from '../circulation/loan-reminders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReadingService } from '../reading/reading.service';
import { SavedSearchesService } from '../reading/saved-searches.service';
import { WishlistService } from '../reading/wishlist.service';
import { ReportSchedulesService } from '../reports/report-schedules.service';
import { NoticesService } from '../notices/notices.service';
import { EventsService } from '../events/events.service';
import { PeriodicalsService } from '../periodicals/periodicals.service';
import { YearReviewService } from '../reading/year-review.service';
import { PlansService } from '../plans/plans.service';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { JobRunResultDto, NotificationChannel } from '@library/contracts';

import { SYSTEM_ACTOR_ID } from '../../common/system-actor';

export type JobName =
  | 'OVERDUE_FINE_SWEEP'
  | 'HOLD_EXPIRY_SWEEP'
  | 'DUE_DATE_REMINDER_SWEEP'
  | 'WISHLIST_ALERT_SWEEP'
  | 'LOAN_PRIVACY_SWEEP'
  | 'SAVED_SEARCH_SWEEP'
  | 'REPORT_EMAIL_SWEEP'
  | 'NOTICE_SWEEP'
  | 'PLAN_ENDING_SWEEP'
  | 'EVENT_REMINDER_SWEEP'
  | 'PERIODICAL_ARCHIVE_SWEEP'
  | 'YEAR_REVIEW_SWEEP'
  | 'NOTIFICATION_DELIVERY_SWEEP';

/**
 * Runs the circulation background jobs. Each run holds a PostgreSQL advisory
 * lock in the organization's tenant database, so the same job can't run twice
 * at once for the same library, even across several API instances (the old
 * in-memory lock only covered one process). If the process dies, Postgres
 * releases the lock with the session.
 */
@Injectable()
export class BackgroundJobsService {
  private readonly logger = new Logger(BackgroundJobsService.name);

  /** Jobs running in *this* API instance, for the status endpoint. */
  private readonly runningHere = new Set<string>();

  constructor(
    private readonly finesService: FinesService,
    private readonly reservationsService: ReservationsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly loanRemindersService: LoanRemindersService,
    private readonly wishlistService: WishlistService,
    private readonly readingService: ReadingService,
    private readonly savedSearchesService: SavedSearchesService,
    private readonly reportSchedulesService: ReportSchedulesService,
    private readonly noticesService: NoticesService,
    private readonly plansService: PlansService,
    private readonly eventsService: EventsService,
    private readonly periodicalsService: PeriodicalsService,
    private readonly yearReviewService: YearReviewService,
  ) {}

  /** Lock key inside the tenant database (one database per organization). */
  static lockKey(jobName: JobName, scope: string): string {
    return `libo-job:${jobName}:${scope}`;
  }

  /**
   * Runs `work` while holding the advisory lock for (job, scope) in the tenant
   * database. Throws ConflictException if another run already holds it.
   */
  private async withJobLock<T>(
    organizationId: string,
    jobName: JobName,
    scope: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = BackgroundJobsService.lockKey(jobName, scope);
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    // Session-level advisory locks belong to one connection, so hold a
    // dedicated one for the duration of the job.
    const runner = tenantDs.createQueryRunner();
    await runner.connect();
    try {
      const [{ locked }] = await runner.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS locked`, [key]);
      if (!locked) {
        throw new ConflictException(
          `Job '${jobName}' is already running for this ${scope === 'org' ? 'organization' : 'library'}. Duplicate execution prevented.`,
        );
      }
      const localKey = `${organizationId}:${key}`;
      this.runningHere.add(localKey);
      try {
        return await work();
      } finally {
        this.runningHere.delete(localKey);
        await runner.query(`SELECT pg_advisory_unlock(hashtext($1))`, [key]).catch(() => undefined);
      }
    } finally {
      await runner.release();
    }
  }

  private async timed(
    jobName: JobName,
    run: () => Promise<Record<string, any>>,
  ): Promise<JobRunResultDto> {
    const start = Date.now();
    try {
      const metrics = await run();
      return { jobName, success: true, executedAt: new Date().toISOString(), durationMs: Date.now() - start, metrics };
    } catch (err: any) {
      if (err instanceof ConflictException) throw err;
      this.logger.error(`Job ${jobName} failed: ${err.message}`, err.stack);
      return {
        jobName,
        success: false,
        executedAt: new Date().toISOString(),
        durationMs: Date.now() - start,
        metrics: {},
        error: err.message,
      };
    }
  }

  /** Charges any overdue days not yet charged (idempotent per loan and day). */
  async runOverdueFineSweep(
    organizationId: string,
    libraryId: string,
    actorUserId = SYSTEM_ACTOR_ID,
  ): Promise<JobRunResultDto> {
    const jobName: JobName = 'OVERDUE_FINE_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => {
        const start = Date.now();
        const result = await this.finesService.generateOverdueFines(organizationId, libraryId);
        await this.auditService.log(organizationId, {
          libraryId,
          actorUserId,
          action: 'BACKGROUND_JOB_OVERDUE_FINES',
          entityType: 'JOB',
          entityId: SYSTEM_ACTOR_ID,
          newValue: { ...result, durationMs: Date.now() - start },
        });
        return result;
      }),
    );
  }

  /** Expires pickups past their 72-hour window and reallocates the copies. */
  async runHoldExpirySweep(
    organizationId: string,
    libraryId: string,
    actorUserId = SYSTEM_ACTOR_ID,
  ): Promise<JobRunResultDto> {
    const jobName: JobName = 'HOLD_EXPIRY_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => {
        const start = Date.now();
        const result = await this.reservationsService.processExpiries(organizationId, libraryId);
        await this.auditService.log(organizationId, {
          libraryId,
          actorUserId,
          action: 'BACKGROUND_JOB_HOLD_EXPIRIES',
          entityType: 'JOB',
          entityId: SYSTEM_ACTOR_ID,
          newValue: { ...result, durationMs: Date.now() - start },
        });
        return result;
      }),
    );
  }

  /**
   * Sends due-soon and overdue reminders that haven't gone out yet. Scheduled
   * runs stay quiet outside 9:00-21:00 library time; staff-started runs don't.
   */
  async runDueDateReminderSweep(
    organizationId: string,
    libraryId: string,
    actorUserId = SYSTEM_ACTOR_ID,
    respectQuietHours = true,
  ): Promise<JobRunResultDto> {
    const jobName: JobName = 'DUE_DATE_REMINDER_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => {
        const result = await this.loanRemindersService.sendDueDateReminders(organizationId, libraryId, {
          respectQuietHours,
        });
        // Hourly runs mostly send nothing; only runs that did something are worth an audit entry.
        if (result.dueSoonSent + result.overdueSent > 0 || actorUserId !== SYSTEM_ACTOR_ID) {
          await this.auditService.log(organizationId, {
            libraryId,
            actorUserId,
            action: 'BACKGROUND_JOB_DUE_DATE_REMINDERS',
            entityType: 'JOB',
            entityId: SYSTEM_ACTOR_ID,
            newValue: { ...result },
          });
        }
        return { ...result };
      }),
    );
  }

  /** Warns members whose plan ends within a week; quiet outside 9:00-21:00 library time. */
  async runPlanEndingSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'PLAN_ENDING_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({ ...(await this.plansService.sendEndingWarnings(organizationId, libraryId)) })),
    );
  }

  /** Withdraws issues of magazines and newspapers older than their library keeps them. */
  async runPeriodicalArchiveSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'PERIODICAL_ARCHIVE_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({ ...(await this.periodicalsService.archiveOld(organizationId, libraryId)) })),
    );
  }

  /** In December, tells readers their year in books is ready; quiet outside 9:00-21:00 library time. */
  async runYearReviewSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'YEAR_REVIEW_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({ ...(await this.yearReviewService.announce(organizationId, libraryId)) })),
    );
  }

  /** Reminds people of events they signed up for, a day before; quiet outside 9:00-21:00 library time. */
  async runEventReminderSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'EVENT_REMINDER_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({ ...(await this.eventsService.sendReminders(organizationId, libraryId)) })),
    );
  }

  /** Notifies members of notices whose first day has come. */
  async runNoticeSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'NOTICE_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({ ...(await this.noticesService.sendDue(organizationId, libraryId)) })),
    );
  }

  /** Removes the borrower from old, settled loans their reader didn't choose to keep. */
  async runLoanPrivacySweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'LOAN_PRIVACY_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({
        ...(await this.readingService.forgetOldBorrowers(organizationId, libraryId)),
      })),
    );
  }

  /** Tells readers about want-to-read books that are back on the shelf; quiet outside 9:00-21:00 library time. */
  async runWishlistAlertSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'WISHLIST_ALERT_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({
        ...(await this.wishlistService.sendBackOnShelfAlerts(organizationId, libraryId)),
      })),
    );
  }

  /** Once a day per library, tells readers about new books matching their saved searches. */
  async runSavedSearchSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'SAVED_SEARCH_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({
        ...(await this.savedSearchesService.sendNewBookAlerts(organizationId, libraryId)),
      })),
    );
  }

  /** Emails the scheduled reports whose day has come. */
  async runReportEmailSweep(organizationId: string, libraryId: string): Promise<JobRunResultDto> {
    const jobName: JobName = 'REPORT_EMAIL_SWEEP';
    return this.withJobLock(organizationId, jobName, libraryId, () =>
      this.timed(jobName, async () => ({
        ...(await this.reportSchedulesService.sendDue(organizationId, libraryId)),
      })),
    );
  }

  /**
   * Retries pending/failed notification deliveries. Deliveries are stored per
   * organization, so the lock covers the whole organization.
   */
  async runNotificationDeliverySweep(
    organizationId: string,
    simulateFailuresForChannels: NotificationChannel[] = [],
  ): Promise<JobRunResultDto> {
    const jobName: JobName = 'NOTIFICATION_DELIVERY_SWEEP';
    return this.withJobLock(organizationId, jobName, 'org', () =>
      this.timed(jobName, () =>
        this.notificationsService.processDeliveries(organizationId, simulateFailuresForChannels),
      ),
    );
  }

  /** Jobs currently running in this API instance (other instances are not visible here). */
  getActiveJobs(): string[] {
    return Array.from(this.runningHere);
  }
}
