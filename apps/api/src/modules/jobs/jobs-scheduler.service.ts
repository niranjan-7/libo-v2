import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { ErrorSummaryService } from '../error-events/error-summary.service';
import { TenantDatabaseRegistryService } from '../control-plane/tenant-database-registry.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { BackgroundJobsService, JobName } from './background-jobs.service';

export interface SweepSummary {
  jobName: JobName;
  ran: number;
  skippedBusy: number;
  failed: number;
}

/**
 * Runs the circulation jobs on a schedule for every library of every healthy
 * tenant. Disabled when SCHEDULED_JOBS_ENABLED is 'false' (tests, CI, or
 * extra API instances that shouldn't schedule). Running on several instances is
 * still safe: each run takes a per-library database lock, and a busy lock is
 * skipped rather than waited on.
 *
 * - Hold expiry: every 15 minutes (pickup windows are 72 hours).
 * - Overdue fines: hourly. Fines are unique per loan and day, so repeated runs
 *   never double-charge; hourly runs pick up each library's new day promptly.
 * - Due-date reminders: hourly; each reminder goes out once, and only between
 *   9:00 and 21:00 library time.
 * - Want-to-read alerts: every 5 minutes, between 9:00 and 21:00 library time.
 * - Saved searches and scheduled reports: hourly, but each goes out once on its
 *   day, from 9:00 library time.
 * - Notices: hourly; each is put in members' notifications once, on its first day.
 * - Membership plans: hourly; one warning a week before a plan ends.
 * - Event reminders: hourly; one a day before each event, between 9:00 and 21:00 library time.
 * - Year in review: hourly in December; once per reader, between 9:00 and 21:00 library time.
 * - Old magazines and newspapers: daily.
 * - Loan privacy: daily; old, settled loans lose their borrower.
 * - Notification delivery retries: every 5 minutes.
 * - Error summaries: hourly; one email a day to owners and admins, only when an error is new.
 * - Unfinished organizations: every 15 minutes; removes what interrupted sign-ups left behind.
 */
@Injectable()
export class JobsSchedulerService {
  private readonly logger = new Logger(JobsSchedulerService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly registryService: TenantDatabaseRegistryService,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly jobs: BackgroundJobsService,
    private readonly errorSummaries: ErrorSummaryService,
  ) {}

  get enabled(): boolean {
    return this.configService.get<string>('SCHEDULED_JOBS_ENABLED', 'true') !== 'false';
  }

  @Cron('*/15 * * * *', { name: 'hold-expiry-sweep' })
  async scheduledHoldExpiry(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('HOLD_EXPIRY_SWEEP');
  }

  @Cron('5 * * * *', { name: 'overdue-fine-sweep' })
  async scheduledOverdueFines(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('OVERDUE_FINE_SWEEP');
  }

  @Cron('20 * * * *', { name: 'due-date-reminder-sweep' })
  async scheduledDueDateReminders(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('DUE_DATE_REMINDER_SWEEP');
  }

  @Cron('*/5 * * * *', { name: 'wishlist-alert-sweep' })
  async scheduledWishlistAlerts(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('WISHLIST_ALERT_SWEEP');
  }

  @Cron('40 21 * * *', { name: 'loan-privacy-sweep' })
  async scheduledLoanPrivacy(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('LOAN_PRIVACY_SWEEP');
  }

  @Cron('10 * * * *', { name: 'notice-sweep' })
  async scheduledNotices(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('NOTICE_SWEEP');
  }

  @Cron('30 * * * *', { name: 'plan-ending-sweep' })
  async scheduledPlanWarnings(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('PLAN_ENDING_SWEEP');
  }

  @Cron('10 22 * * *', { name: 'periodical-archive-sweep' })
  async scheduledPeriodicalArchive(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('PERIODICAL_ARCHIVE_SWEEP');
  }

  @Cron('55 * * 12 *', { name: 'year-review-sweep' })
  async scheduledYearReviews(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('YEAR_REVIEW_SWEEP');
  }

  @Cron('50 * * * *', { name: 'event-reminder-sweep' })
  async scheduledEventReminders(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('EVENT_REMINDER_SWEEP');
  }

  @Cron('25 * * * *', { name: 'saved-search-sweep' })
  async scheduledSavedSearches(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('SAVED_SEARCH_SWEEP');
  }

  @Cron('35 * * * *', { name: 'report-email-sweep' })
  async scheduledReportEmails(): Promise<void> {
    if (this.enabled) await this.sweepAllLibraries('REPORT_EMAIL_SWEEP');
  }

  @Cron('*/5 * * * *', { name: 'notification-delivery-sweep' })
  async scheduledNotificationDelivery(): Promise<void> {
    if (this.enabled) await this.sweepAllOrganizations();
  }

  @Cron('45 * * * *', { name: 'error-summary' })
  async scheduledErrorSummaries(): Promise<void> {
    if (!this.enabled) return;
    const sent = await this.errorSummaries.sendAll();
    if (sent) this.logger.log(`Emailed new errors to the owners and admins of ${sent} organization(s)`);
  }

  @Cron('7-59/15 * * * *', { name: 'abandoned-organization-sweep' })
  async scheduledAbandonedOrganizations(): Promise<void> {
    if (!this.enabled) return;
    const removed = await this.registryService.discardAbandonedOrganizations();
    if (removed) this.logger.log(`Removed ${removed} organization(s) that were never fully set up`);
  }

  /**
   * Runs a per-library job for every active library in every healthy tenant.
   * `onlyOrganizationIds` narrows the sweep (used by tests and manual runs).
   */
  async sweepAllLibraries(
    jobName: Exclude<JobName, 'NOTIFICATION_DELIVERY_SWEEP'>,
    onlyOrganizationIds?: string[],
  ): Promise<SweepSummary> {
    const summary: SweepSummary = { jobName, ran: 0, skippedBusy: 0, failed: 0 };
    for (const orgId of await this.organizations(onlyOrganizationIds)) {
      let libraryIds: string[];
      try {
        const rows = await this.tenantConnectionService.withTenant(orgId, (db) =>
          db.query(`SELECT "library_id" FROM "libraries" WHERE "status" = 'ACTIVE'`),
        );
        libraryIds = rows.map((r: any) => r.library_id);
      } catch (err: any) {
        summary.failed++;
        this.logger.error(`${jobName}: could not list libraries for org ${orgId}: ${err.message}`);
        continue;
      }
      for (const libraryId of libraryIds) {
        await this.runOne(summary, `${orgId}/${libraryId}`, () => {
          if (jobName === 'HOLD_EXPIRY_SWEEP') return this.jobs.runHoldExpirySweep(orgId, libraryId);
          if (jobName === 'DUE_DATE_REMINDER_SWEEP') return this.jobs.runDueDateReminderSweep(orgId, libraryId);
          if (jobName === 'WISHLIST_ALERT_SWEEP') return this.jobs.runWishlistAlertSweep(orgId, libraryId);
          if (jobName === 'PLAN_ENDING_SWEEP') return this.jobs.runPlanEndingSweep(orgId, libraryId);
          if (jobName === 'EVENT_REMINDER_SWEEP') return this.jobs.runEventReminderSweep(orgId, libraryId);
          if (jobName === 'PERIODICAL_ARCHIVE_SWEEP') return this.jobs.runPeriodicalArchiveSweep(orgId, libraryId);
          if (jobName === 'YEAR_REVIEW_SWEEP') return this.jobs.runYearReviewSweep(orgId, libraryId);
          if (jobName === 'NOTICE_SWEEP') return this.jobs.runNoticeSweep(orgId, libraryId);
          if (jobName === 'LOAN_PRIVACY_SWEEP') return this.jobs.runLoanPrivacySweep(orgId, libraryId);
          if (jobName === 'SAVED_SEARCH_SWEEP') return this.jobs.runSavedSearchSweep(orgId, libraryId);
          if (jobName === 'REPORT_EMAIL_SWEEP') return this.jobs.runReportEmailSweep(orgId, libraryId);
          return this.jobs.runOverdueFineSweep(orgId, libraryId);
        });
      }
    }
    this.logSummary(summary);
    return summary;
  }

  /** Runs the organization-wide notification delivery job for every healthy tenant. */
  async sweepAllOrganizations(onlyOrganizationIds?: string[]): Promise<SweepSummary> {
    const summary: SweepSummary = { jobName: 'NOTIFICATION_DELIVERY_SWEEP', ran: 0, skippedBusy: 0, failed: 0 };
    for (const orgId of await this.organizations(onlyOrganizationIds)) {
      await this.runOne(summary, orgId, () => this.jobs.runNotificationDeliverySweep(orgId));
    }
    this.logSummary(summary);
    return summary;
  }

  private async organizations(only?: string[]): Promise<string[]> {
    const healthy = await this.registryService.listHealthyOrganizationIds();
    return only ? healthy.filter((id) => only.includes(id)) : healthy;
  }

  private async runOne(summary: SweepSummary, target: string, run: () => Promise<{ success: boolean; error?: string }>) {
    try {
      // Lets go of this organization's database before moving on to the next.
      const result = await this.tenantConnectionService.runInScope(run);
      if (result.success) summary.ran++;
      else {
        summary.failed++;
        this.logger.error(`${summary.jobName} failed for ${target}: ${result.error}`);
      }
    } catch (err: any) {
      if (err instanceof ConflictException) {
        summary.skippedBusy++; // another instance (or a manual run) is already doing it
      } else {
        summary.failed++;
        this.logger.error(`${summary.jobName} failed for ${target}: ${err.message}`);
      }
    }
  }

  private logSummary(s: SweepSummary) {
    const line = `${s.jobName}: ${s.ran} ran, ${s.skippedBusy} skipped (already running), ${s.failed} failed`;
    if (s.failed) this.logger.warn(line);
    else this.logger.log(line);
  }
}
