import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { inQuietHours, validTimeZone } from '../circulation/loan-reminders.service';
import { EmailMessage, EmailServerUnavailableError, EmailService } from '../email/email.service';

/** More than this many errors are only counted. */
const LISTED = 20;

interface NewError {
  id: string;
  source: 'API' | 'WEB';
  name: string;
  message: string;
  route: string | null;
  count: number;
  lastSeen: Date;
}

/** Emails owners and admins the errors that are new, or are back after being resolved, at most once a day. */
@Injectable()
export class ErrorSummaryService {
  private readonly logger = new Logger(ErrorSummaryService.name);

  constructor(
    @InjectDataSource() private readonly controlPlane: DataSource,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  /** Returns how many organizations were emailed. One that fails doesn't stop the others. */
  async sendAll(now = new Date(), onlyOrganizationIds?: string[]): Promise<number> {
    // Without email the errors stay new, for when it is set up.
    if (!this.email.configured) return 0;
    const organizations: { id: string; name: string; timezone: string | null }[] = await this.controlPlane.query(
      `SELECT o."organization_id" AS "id", o."name",
              (SELECT l."timezone" FROM "libraries_directory" l WHERE l."organization_id" = o."organization_id" ORDER BY l."created_at" LIMIT 1) AS "timezone"
       FROM "organizations" o
       WHERE o."status" = 'ACTIVE' AND ($1::uuid[] IS NULL OR o."organization_id" = ANY($1))
         AND EXISTS (SELECT 1 FROM "error_events" e
                     WHERE e."organization_id" = o."organization_id" AND e."summarized_at" IS NULL AND e."resolved_at" IS NULL)`,
      [onlyOrganizationIds ?? null],
    );
    let sent = 0;
    for (const { id, name, timezone } of organizations) {
      const timeZone = validTimeZone(timezone ?? undefined);
      if (inQuietHours(now, timeZone)) continue;
      try {
        if (await this.send(id, name, timeZone, now)) sent++;
      } catch (err) {
        this.logger.warn(`The error summary for organization ${id} was not sent: ${(err as Error).message}`);
        if (err instanceof EmailServerUnavailableError) break; // the others would only wait for it too
      }
    }
    return sent;
  }

  private send(organizationId: string, name: string, timeZone: string, now: Date): Promise<boolean> {
    // The transaction holds the lock, so two instances can't both send it.
    return this.controlPlane.transaction(async (manager) => {
      const [{ mine }] = await manager.query(`SELECT pg_try_advisory_xact_lock(hashtext('error_summary:' || $1)) AS "mine"`, [organizationId]);
      if (!mine) return false;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(now); // YYYY-MM-DD
      const [{ due }] = await manager.query(
        `SELECT "error_summary_on" IS NULL OR "error_summary_on" < $2::date AS "due" FROM "organizations" WHERE "organization_id" = $1`,
        [organizationId, today],
      );
      if (!due) return false;

      const errors: NewError[] = await manager.query(
        `SELECT "error_id" AS "id", "source", "name", "message", "route", "count", "last_seen" AS "lastSeen" FROM "error_events"
         WHERE "organization_id" = $1 AND "summarized_at" IS NULL AND "resolved_at" IS NULL ORDER BY "count" DESC, "last_seen" DESC`,
        [organizationId],
      );
      if (errors.length === 0) return false;
      const ids = errors.map((e) => e.id);
      const [{ others }] = await manager.query(
        `SELECT COUNT(*)::int AS "others" FROM "error_events"
         WHERE "organization_id" = $1 AND "resolved_at" IS NULL AND NOT ("error_id" = ANY($2::uuid[]))`,
        [organizationId, ids],
      );
      const people: { email: string }[] = await manager.query(
        `SELECT u."email" FROM "org_memberships" m JOIN "users" u ON u."user_id" = m."user_id"
         LEFT JOIN "user_preferences" p ON p."user_id" = u."user_id"
         WHERE m."organization_id" = $1 AND m."role" IN ('OWNER', 'ADMIN') AND m."status" = 'ACTIVE' AND u."status" = 'ACTIVE'
           AND COALESCE((p."value"->>'errorSummary')::boolean, TRUE)
         ORDER BY u."email"`,
        [organizationId],
      );
      const delivered = await this.deliver(people.map((p) => p.email), this.compose(name, errors, others, timeZone));

      // Also when nobody wants it: turning it on later must not bring up old errors.
      await manager.query(`UPDATE "error_events" SET "summarized_at" = NOW() WHERE "error_id" = ANY($1::uuid[])`, [ids]);
      if (delivered) {
        await manager.query(`UPDATE "organizations" SET "error_summary_on" = $2 WHERE "organization_id" = $1`, [organizationId, today]);
      }
      return delivered > 0;
    });
  }

  /** One message each, so nobody sees the others' addresses. */
  private async deliver(addresses: string[], message: Omit<EmailMessage, 'to'>): Promise<number> {
    let delivered = 0;
    let failure: Error | undefined;
    for (const address of addresses) {
      try {
        await this.email.send({ ...message, to: [address] });
        delivered++;
      } catch (err) {
        failure = err as Error;
        this.logger.warn(`An error summary was not accepted: ${failure.message}`);
        if (err instanceof EmailServerUnavailableError) break;
      }
    }
    // Tried again in an hour, unless that would send it to someone twice.
    if (failure && delivered === 0) throw failure;
    return delivered;
  }

  private compose(organization: string, errors: NewError[], others: number, timeZone: string): Omit<EmailMessage, 'to'> {
    const when = new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const n = errors.length;
    const lines = errors.slice(0, LISTED).map((e) => {
      const message = e.message.replace(/\s+/g, ' ');
      return [
        `- ${e.source === 'API' ? 'Server' : 'Browser'}: ${e.name}: ${message.length > 200 ? `${message.slice(0, 200)}...` : message}`,
        `  ${e.route ?? 'Unknown place'}, ${e.count === 1 ? 'once' : `${e.count} times`}, last on ${when.format(new Date(e.lastSeen))}`,
      ].join('\n');
    });
    if (n > LISTED) lines.push(`And ${n - LISTED} more.`);
    const site = this.config.get<string>('CORS_ORIGIN', 'http://localhost:5173').replace(/\/$/, '');
    return {
      subject: `${n === 1 ? '1 new error' : `${n} new errors`} in ${organization}`,
      text: [
        `${n === 1 ? 'This error is' : 'These errors are'} new, or came back after being marked resolved:`,
        ...lines,
        ...(others > 0 ? [`${others === 1 ? '1 older error is' : `${others} older errors are`} still open.`] : []),
        `See the details and mark them resolved under App errors:\n${site}/organization`,
        `-- \nOwners and admins get this at most once a day, and only when something is new. Turn it off for yourself under App errors.`,
      ].join('\n\n'),
    };
  }
}
