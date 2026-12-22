import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  CreateReportScheduleRequest,
  ReportFrequency,
  ReportKind,
  ReportRecipientDto,
  ReportScheduleDto,
  ReportSchedulesResponse,
} from '@library/contracts';
import { DataSource } from 'typeorm';
import { SYSTEM_ACTOR_ID } from '../../common/system-actor';
import { AuditService } from '../audit/audit.service';
import { inQuietHours, validTimeZone } from '../circulation/loan-reminders.service';
import { EmailServerUnavailableError, EmailService } from '../email/email.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { coveredPeriod, latestRun, nextRun } from './report-calendar';
import { ReportsService } from './reports.service';

export const MAX_SCHEDULES = 20;
/** Most mail servers refuse messages much bigger than this. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const NAMES: Record<ReportKind, string> = {
  loans: 'Loan history',
  fines: 'Fines',
  inventory: 'Copy inventory',
  members: 'Members',
  weeding: 'Weeding',
  replacements: 'Replacements',
};
/** Reports about a period; the others show how things stand when they are sent. */
const DATED: ReportKind[] = ['loans', 'fines', 'replacements'];

interface ScheduleRow {
  schedule_id: string;
  kind: ReportKind;
  frequency: ReportFrequency;
  recipient_user_ids: string[];
  active: boolean;
  next_run_on: string;
  last_sent_at: Date | null;
  last_error: string | null;
}
const COLUMNS = `"schedule_id", "kind", "frequency", "recipient_user_ids", "active",
  "next_run_on"::text, "last_sent_at", "last_error"`;

/** Reports emailed to a library's staff. Who counts as staff is checked again each time one is sent. */
@Injectable()
export class ReportSchedulesService {
  constructor(
    private readonly controlPlane: DataSource,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly reports: ReportsService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string): Promise<ReportSchedulesResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [rows, staff] = await Promise.all([
      tenantDs.query(`SELECT ${COLUMNS} FROM "report_schedules" WHERE "library_id" = $1 ORDER BY "created_at"`, [libraryId]),
      this.staff(organizationId, libraryId),
    ]);
    return { items: rows.map((r: ScheduleRow) => toDto(r, staff)), staff, emailConfigured: this.email.configured };
  }

  async create(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    dto: CreateReportScheduleRequest,
  ): Promise<ReportScheduleDto> {
    const staff = await this.staff(organizationId, libraryId);
    const recipients = [...new Set(dto.recipientUserIds)];
    if (recipients.some((id) => !staff.some((s) => s.userId === id))) {
      throw new BadRequestException("Reports can only go to this library's staff.");
    }
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [{ saved }] = await tenantDs.query(
      `SELECT COUNT(*)::int AS saved FROM "report_schedules" WHERE "library_id" = $1`,
      [libraryId],
    );
    if (saved >= MAX_SCHEDULES) {
      throw new BadRequestException(`A library can have ${MAX_SCHEDULES} scheduled reports. Remove one to add another.`);
    }
    const { today } = await this.library(organizationId, libraryId, new Date());
    const [row] = await tenantDs.query(
      `INSERT INTO "report_schedules" ("library_id", "kind", "frequency", "recipient_user_ids", "next_run_on", "created_by_user_id")
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
      [libraryId, dto.kind, dto.frequency, recipients, nextRun(dto.frequency, today), actorUserId],
    );
    await this.log(organizationId, libraryId, actorUserId, 'REPORT_SCHEDULE_CREATED', row);
    return toDto(row, staff);
  }

  /** A schedule that is turned back on waits for its next day rather than catching up. */
  async setActive(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    scheduleId: string,
    active: boolean,
  ): Promise<ReportScheduleDto> {
    const current = await this.find(organizationId, libraryId, scheduleId);
    const { today } = await this.library(organizationId, libraryId, new Date());
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [rows] = await tenantDs.query(
      `UPDATE "report_schedules" SET "active" = $2, "next_run_on" = $3 WHERE "schedule_id" = $1 RETURNING ${COLUMNS}`,
      [scheduleId, active, active && !current.active ? nextRun(current.frequency, today) : current.next_run_on],
    );
    if (!rows[0]) throw new NotFoundException('That scheduled report no longer exists.');
    await this.log(organizationId, libraryId, actorUserId, active ? 'REPORT_SCHEDULE_RESUMED' : 'REPORT_SCHEDULE_PAUSED', rows[0]);
    return toDto(rows[0], await this.staff(organizationId, libraryId));
  }

  async remove(organizationId: string, libraryId: string, actorUserId: string, scheduleId: string): Promise<void> {
    const row = await this.find(organizationId, libraryId, scheduleId);
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(`DELETE FROM "report_schedules" WHERE "schedule_id" = $1`, [scheduleId]);
    await this.log(organizationId, libraryId, actorUserId, 'REPORT_SCHEDULE_REMOVED', row);
  }

  /** Sends the latest report straight away, without changing when the next one goes out. */
  async sendNow(organizationId: string, libraryId: string, actorUserId: string, scheduleId: string): Promise<{ sentTo: number }> {
    if (!this.email.configured) throw new ServiceUnavailableException("Email isn't set up on this server yet.");
    const schedule = await this.find(organizationId, libraryId, scheduleId);
    const library = await this.library(organizationId, libraryId, new Date());
    try {
      const sentTo = await this.deliver(organizationId, libraryId, actorUserId, schedule, library);
      if (sentTo === 0) throw new BadRequestException(NOBODY_LEFT);
      return { sentTo };
    } catch (err: any) {
      if (err instanceof EmailServerUnavailableError) {
        throw new ServiceUnavailableException("The email server can't be reached right now. Try again later.");
      }
      throw err;
    }
  }

  /**
   * Sends every report whose day has come. One that fails is tried again next hour.
   * After a long outage only the latest period is sent, not every one that was missed.
   */
  async sendDue(
    organizationId: string,
    libraryId: string,
    { now = new Date() }: { now?: Date } = {},
  ): Promise<{ sent: number; failed: number }> {
    const result = { sent: 0, failed: 0 };
    if (!this.email.configured) return result;
    const library = await this.library(organizationId, libraryId, now);
    if (inQuietHours(now, library.timeZone)) return result;
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const due: ScheduleRow[] = await tenantDs.query(
      `SELECT ${COLUMNS} FROM "report_schedules"
       WHERE "library_id" = $1 AND "active" AND "next_run_on" <= $2 ORDER BY "created_at"`,
      [libraryId, library.today],
    );
    for (const schedule of due) {
      try {
        const sentTo = await this.deliver(organizationId, libraryId, SYSTEM_ACTOR_ID, schedule, library);
        await tenantDs.query(
          `UPDATE "report_schedules" SET "next_run_on" = $2, "last_error" = $3 WHERE "schedule_id" = $1`,
          [schedule.schedule_id, nextRun(schedule.frequency, library.today), sentTo > 0 ? null : NOBODY_LEFT],
        );
        if (sentTo > 0) result.sent++;
      } catch (err: any) {
        result.failed++;
        await tenantDs.query(`UPDATE "report_schedules" SET "last_error" = $2 WHERE "schedule_id" = $1`, [
          schedule.schedule_id,
          String(err?.message || err).slice(0, 500),
        ]);
        if (err instanceof EmailServerUnavailableError) break;
      }
    }
    return result;
  }

  /** Returns how many people it went to: 0 when nobody chosen is staff any more. */
  private async deliver(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    schedule: ScheduleRow,
    library: { name: string; today: string },
  ): Promise<number> {
    const { kind, frequency } = schedule;
    const recipients = toDto(schedule, await this.staff(organizationId, libraryId)).recipients;
    if (recipients.length === 0) return 0;

    const period = DATED.includes(kind) ? coveredPeriod(frequency, latestRun(frequency, library.today)) : null;
    const { csv, today } = await this.reports.buildFile(organizationId, libraryId, kind, period ?? {});
    const covers = !period ? `as of ${today}` : period.from === period.to ? period.from : `${period.from} to ${period.to}`;
    const tooBig = Buffer.byteLength(csv) > MAX_ATTACHMENT_BYTES;
    await this.email.send({
      to: recipients.map((r) => r.email),
      subject: `${NAMES[kind]}, ${library.name}, ${covers}`,
      text: [
        tooBig
          ? `The ${NAMES[kind]} report (${covers}) is too large to email. Download it from Branch Analytics instead.`
          : `The ${NAMES[kind]} report (${covers}) is attached. It opens in Excel, Google Sheets or Numbers.`,
        "Reports can hold readers' personal details, so please keep them within the library.",
        `-- \n${library.name}`,
      ].join('\n\n'),
      attachments: tooBig
        ? []
        : [{ filename: `${kind}-${period?.to ?? today}.csv`, content: csv, contentType: 'text/csv; charset=utf-8' }],
    });

    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    await tenantDs.query(
      `UPDATE "report_schedules" SET "last_sent_at" = NOW(), "last_error" = NULL WHERE "schedule_id" = $1`,
      [schedule.schedule_id],
    );
    await this.log(organizationId, libraryId, actorUserId, 'REPORT_EMAILED', schedule, {
      covers,
      sentTo: recipients.map((r) => r.userId),
    });
    return recipients.length;
  }

  /** Owners and admins of the organization, and this library's librarians. */
  private async staff(organizationId: string, libraryId: string): Promise<ReportRecipientDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const librarians = await tenantDs.query(
      `SELECT "user_id" FROM "library_memberships"
       WHERE "library_id" = $1 AND "role" = 'LIBRARIAN' AND "status" = 'ACTIVE'`,
      [libraryId],
    );
    return this.controlPlane.query(
      `SELECT u."user_id" AS "userId", COALESCE(NULLIF(u."display_name", ''), u."email") AS "name", u."email"
       FROM "org_memberships" m JOIN "users" u ON u."user_id" = m."user_id"
       WHERE m."organization_id" = $1 AND m."status" = 'ACTIVE' AND u."status" = 'ACTIVE'
         AND (m."role" IN ('OWNER', 'ADMIN') OR m."user_id" = ANY($2::uuid[]))
       ORDER BY 2`,
      [organizationId, librarians.map((l: any) => l.user_id)],
    );
  }

  private async library(organizationId: string, libraryId: string, now: Date) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await tenantDs.query(`SELECT "name", "timezone" FROM "libraries" WHERE "library_id" = $1`, [libraryId]);
    const timeZone = validTimeZone(row?.timezone);
    // en-CA writes dates as YYYY-MM-DD.
    return { name: row.name as string, timeZone, today: new Intl.DateTimeFormat('en-CA', { timeZone }).format(now) };
  }

  private async find(organizationId: string, libraryId: string, scheduleId: string): Promise<ScheduleRow> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await tenantDs.query(
      `SELECT ${COLUMNS} FROM "report_schedules" WHERE "schedule_id" = $1 AND "library_id" = $2`,
      [scheduleId, libraryId],
    );
    if (!row) throw new NotFoundException('That scheduled report no longer exists.');
    return row;
  }

  private log(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    action: string,
    { schedule_id, kind, frequency, recipient_user_ids }: ScheduleRow,
    extra: Record<string, unknown> = {},
  ) {
    return this.audit.log(organizationId, {
      libraryId,
      actorUserId,
      action,
      entityType: 'REPORT_SCHEDULE',
      entityId: schedule_id,
      newValue: { kind, frequency, recipients: recipient_user_ids, ...extra },
    });
  }
}

const NOBODY_LEFT = 'Nobody it was meant for is on the staff any more.';

function toDto(row: ScheduleRow, staff: ReportRecipientDto[]): ReportScheduleDto {
  return {
    scheduleId: row.schedule_id,
    kind: row.kind,
    frequency: row.frequency,
    recipients: staff.filter((s) => row.recipient_user_ids.includes(s.userId)),
    active: row.active,
    nextRunOn: row.next_run_on,
    lastSentAt: row.last_sent_at ? new Date(row.last_sent_at).toISOString() : null,
    lastError: row.last_error,
  };
}
