import { Injectable, Logger } from '@nestjs/common';
import { DueDateReminderResult } from '@library/contracts';
import { linkHolds } from '../family/family-rules';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { NotificationsService } from '../notifications/notifications.service';
import { formatLibraryDate as formatDate } from '../../common/library-date';
import { dailyFine, loadFineRules, loadNormalRate, rulesOn } from '../fines/fine-rules';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** "Due soon" goes out once a loan is due within this many hours. */
export const DUE_SOON_HOURS = 48;
/** Overdue reminders repeat this often... */
export const OVERDUE_REPEAT_DAYS = 7;
/** ...and stop after this long; by then it's a matter for the desk (lost item, phone call). */
export const OVERDUE_STOP_DAYS = 56;
/** Scheduled runs send only between these local hours: [start, end). */
export const SEND_FROM_HOUR = 9;
export const SEND_UNTIL_HOUR = 21;

const FALLBACK_TIME_ZONE = 'Asia/Kolkata';

export interface ReminderRunOptions {
  /** The moment the run happens. Tests pass a fixed time. */
  now?: Date;
  /** Scheduled runs stay quiet at night; a run started by staff sends whatever the time. */
  respectQuietHours?: boolean;
}

/**
 * Due-date reminders: one "due soon" message 2 days before a loan is due, then an
 * "overdue" message on the first day and every 7 days after, for up to 8 weeks.
 *
 * Each reminder has a dedupe key (loan + due date, or loan + overdue week), so
 * the hourly job can run as often as it likes without repeating a reminder, and a
 * renewed loan gets a fresh "due soon" for its new date. Readers who switched
 * reminders off are skipped. Reminders go to the in-app inbox and the email
 * queue (see NotificationSender for how email is sent).
 */
@Injectable()
export class LoanRemindersService {
  private readonly logger = new Logger(LoanRemindersService.name);

  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async sendDueDateReminders(
    organizationId: string,
    libraryId: string,
    { now = new Date(), respectQuietHours = true }: ReminderRunOptions = {},
  ): Promise<DueDateReminderResult> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [library] = await tenantDs.query(`SELECT "timezone" FROM "libraries" WHERE "library_id" = $1`, [
      libraryId,
    ]);
    const timeZone = validTimeZone(library?.timezone);

    if (respectQuietHours && inQuietHours(now, timeZone)) {
      return { dueSoonSent: 0, overdueSent: 0, quietHours: true };
    }

    const loans: Array<{
      loan_id: string;
      reader_user_id: string;
      due_at: Date;
      barcode: string;
      title: string;
      format: string | null;
      plan_id: string | null;
    }> = await tenantDs.query(
      `SELECT l.loan_id, l.reader_user_id, l.due_at, l.plan_id, e.format, c.barcode, b.title
       FROM "loans" l
       JOIN "book_copies" c ON c.copy_id = l.copy_id
       JOIN "book_editions" e ON e.edition_id = c.edition_id
       JOIN "books" b ON b.book_id = e.book_id
       -- For a child without a sign-in, the parent gets the message and decides
       LEFT JOIN "family_links" f ON f.child_user_id = l.reader_user_id AND NOT f.own_sign_in AND ${linkHolds('f')}
       LEFT JOIN "notification_preferences" np ON np.user_id = COALESCE(f.guardian_user_id, l.reader_user_id)
       WHERE l.library_id = $1
         AND l.status IN ('ACTIVE', 'OVERDUE')
         AND l.returned_at IS NULL
         AND l.due_at <= $2::timestamptz + make_interval(hours => $3)
         AND l.due_at > $2::timestamptz - make_interval(days => $4)
         AND COALESCE(np.due_date_reminders, TRUE)
       ORDER BY l.due_at ASC`,
      [libraryId, now.toISOString(), DUE_SOON_HOURS, OVERDUE_STOP_DAYS],
    );
    if (loans.length === 0) return { dueSoonSent: 0, overdueSent: 0, quietHours: false };

    const candidates = loans.map((loan) => {
      const dueAt = new Date(loan.due_at);
      const overdueMs = now.getTime() - dueAt.getTime();
      const overdue = overdueMs >= 0;
      const daysOverdue = overdue ? Math.floor(overdueMs / DAY_MS) : 0;
      const dedupeKey = overdue
        ? `loan-reminder-overdue:${loan.loan_id}:w${Math.floor(daysOverdue / OVERDUE_REPEAT_DAYS)}`
        : `loan-reminder-due-soon:${loan.loan_id}:${dueAt.toISOString()}`;
      return { loan, dueAt, overdue, daysOverdue, dedupeKey };
    });

    const existing = await tenantDs.query(`SELECT "dedupe_key" FROM "notifications" WHERE "dedupe_key" = ANY($1)`, [
      candidates.map((c) => c.dedupeKey),
    ]);
    const alreadySent = new Set<string>(existing.map((r: any) => r.dedupe_key));

    const normal = await loadNormalRate(tenantDs, libraryId);
    const today = (await loadLibraryCalendar(tenantDs, libraryId)).localDate(now);
    const rules = rulesOn(await loadFineRules(tenantDs, libraryId), today);

    let dueSoonSent = 0;
    let overdueSent = 0;
    for (const c of candidates) {
      if (alreadySent.has(c.dedupeKey)) continue;
      const { title, body } = c.overdue
        ? overdueMessage(c.loan, c.dueAt, c.daysOverdue, timeZone, {
            rate: dailyFine(rules, { format: c.loan.format, planId: c.loan.plan_id }, normal.dailyRate),
            currency: normal.currencyCode,
          })
        : dueSoonMessage(c.loan, c.dueAt, timeZone);
      try {
        await this.notificationsService.createNotification(organizationId, {
          userId: c.loan.reader_user_id,
          libraryId,
          eventType: c.overdue ? 'LOAN_OVERDUE_REMINDER' : 'LOAN_DUE_SOON',
          title,
          body,
          dedupeKey: c.dedupeKey,
          payload: { loanId: c.loan.loan_id, dueAt: c.dueAt.toISOString(), barcode: c.loan.barcode },
        });
        if (c.overdue) overdueSent++;
        else dueSoonSent++;
      } catch (err: any) {
        // One bad row shouldn't stop everyone else's reminders; the next run retries it.
        this.logger.warn(`Reminder for loan ${c.loan.loan_id} failed: ${err.message}`);
      }
    }

    return { dueSoonSent, overdueSent, quietHours: false };
  }
}

/** Whether a scheduled message would arrive at a decent hour. */
export function inQuietHours(at: Date, timeZone: string): boolean {
  const hour = localHour(at, timeZone);
  return hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR;
}

export function validTimeZone(tz: string | undefined): string {
  if (!tz) return FALLBACK_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

function localHour(at: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(at);
  return parseInt(hour, 10);
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function dueSoonMessage(loan: { title: string; barcode: string }, dueAt: Date, timeZone: string) {
  return {
    title: `Due soon: ${loan.title}`,
    body:
      `"${loan.title}" (${loan.barcode}) is due back on ${formatDate(dueAt, timeZone)}. ` +
      `You can renew it from My loans if nobody is waiting for it.`,
  };
}

function overdueMessage(
  loan: { title: string; barcode: string },
  dueAt: Date,
  daysOverdue: number,
  timeZone: string,
  { rate, currency }: { rate: number; currency: string },
) {
  const fine = rate > 0 ? ` Fines are ${formatMoney(rate, currency)} a day until it's returned.` : '';
  const late = daysOverdue >= 1 ? ` and is ${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue` : '';
  return {
    title: `Overdue: ${loan.title}`,
    body: `"${loan.title}" (${loan.barcode}) was due on ${formatDate(dueAt, timeZone)}${late}. Please return it.${fine}`,
  };
}
