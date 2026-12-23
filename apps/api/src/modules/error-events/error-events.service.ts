import { Injectable, Logger, NotFoundException, OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ClientErrorReport, ErrorEventDetailDto, ErrorEventSummaryDto, ErrorSource } from '@library/contracts';
import { MAX_STACK, fingerprint, normalizePath, scrub } from './error-scrub';

export interface ErrorOccurrence {
  source: ErrorSource;
  name: string;
  message: string;
  stack?: string | null;
  route?: string | null;
  statusCode?: number | null;
  release?: string | null;
  organizationId?: string | null;
  libraryId?: string | null;
}

interface Pending {
  occurrence: ErrorOccurrence;
  fingerprint: string;
  extra: number;
  timer: NodeJS.Timeout;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (value?: string | null) => (value && UUID_RE.test(value) ? value : null);

export const API_RELEASE = process.env.APP_RELEASE || process.env.npm_package_version || 'dev';

/**
 * Error monitoring, kept in the control-plane database: identical errors
 * (same fingerprint, same organization) are one row with a count.
 *
 * Recording never throws and never blocks a response. A burst of the same
 * error is written once, then once more at the end of the window with the
 * extra count, so a failing endpoint under load can't flood the database.
 */
@Injectable()
export class ErrorEventsService implements OnApplicationShutdown {
  private readonly logger = new Logger(ErrorEventsService.name);
  private readonly pending = new Map<string, Pending>();
  /** Writes in flight, so tests (and shutdown) can wait for them. */
  private readonly inFlight = new Set<Promise<void>>();

  /** Repeats of one error inside this window are written together. */
  burstWindowMs = 5000;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Records an error occurrence: best effort, never throws. */
  record(occurrence: ErrorOccurrence): void {
    try {
      const clean: ErrorOccurrence = {
        ...occurrence,
        name: scrub(occurrence.name || 'Error', 200) || 'Error',
        message: scrub(occurrence.message) || '(no message)',
        stack: occurrence.stack ? scrub(occurrence.stack, MAX_STACK) : null,
        route: occurrence.route ? scrub(occurrence.route, 400) : null,
        release: occurrence.release ? scrub(occurrence.release, 100) : null,
        organizationId: asUuid(occurrence.organizationId),
        libraryId: asUuid(occurrence.libraryId),
      };
      const fp = fingerprint(clean.source, clean.name, clean.message, clean.stack);
      const key = `${fp}|${clean.organizationId ?? ''}`;

      const existing = this.pending.get(key);
      if (existing) {
        existing.extra += 1;
        existing.occurrence = clean; // keep the latest message, route and release
        return;
      }
      const timer = setTimeout(() => this.flushKey(key), this.burstWindowMs);
      timer.unref?.();
      this.pending.set(key, { occurrence: clean, fingerprint: fp, extra: 0, timer });
      this.track(this.write(clean, fp, 1));
    } catch (err) {
      this.logger.warn(`Could not record an error: ${(err as Error)?.message}`);
    }
  }

  /** Writes any batched repeats now and waits for every write (tests, shutdown). */
  async flush(): Promise<void> {
    for (const key of [...this.pending.keys()]) this.flushKey(key);
    await Promise.all([...this.inFlight]);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.flush();
  }

  /**
   * A crash reported by the web app. It is only tied to an organization the
   * reporter belongs to (and a library of that organization), so nobody can
   * put errors on another organization's page.
   */
  async recordClientReport(userId: string, report: ClientErrorReport): Promise<void> {
    let organizationId: string | null = null;
    let libraryId: string | null = null;
    const orgId = asUuid(report.organizationId);
    if (orgId) {
      const [member] = await this.dataSource.query(
        `SELECT 1 FROM "org_memberships" WHERE "organization_id" = $1 AND "user_id" = $2 LIMIT 1`,
        [orgId, userId],
      );
      if (member) {
        organizationId = orgId;
        const libId = asUuid(report.libraryId);
        if (libId) {
          const [lib] = await this.dataSource.query(
            `SELECT 1 FROM "libraries_directory" WHERE "library_id" = $1 AND "organization_id" = $2 LIMIT 1`,
            [libId, orgId],
          );
          if (lib) libraryId = libId;
        }
      }
    }
    this.record({
      source: 'WEB',
      name: report.name || (report.kind === 'unhandledrejection' ? 'UnhandledRejection' : 'Error'),
      message: report.message,
      stack: report.stack,
      route: normalizePath(report.path),
      release: report.release,
      organizationId,
      libraryId,
    });
  }

  async list(organizationId: string, status: 'open' | 'resolved' | 'all' = 'open'): Promise<ErrorEventSummaryDto[]> {
    const filter =
      status === 'open' ? `AND "resolved_at" IS NULL` : status === 'resolved' ? `AND "resolved_at" IS NOT NULL` : '';
    const rows = await this.dataSource.query(
      `SELECT * FROM "error_events" WHERE "organization_id" = $1 ${filter}
       ORDER BY "last_seen" DESC LIMIT 200`,
      [organizationId],
    );
    return rows.map((r: any) => this.toSummary(r));
  }

  async get(organizationId: string, errorId: string): Promise<ErrorEventDetailDto> {
    const [row] = await this.dataSource.query(
      `SELECT * FROM "error_events" WHERE "error_id" = $1 AND "organization_id" = $2`,
      [errorId, organizationId],
    );
    if (!row) throw new NotFoundException('Error not found');
    return {
      ...this.toSummary(row),
      stack: row.stack,
      statusCode: row.status_code,
      resolvedByUserId: row.resolved_by,
    };
  }

  /** Marks a group resolved; it reopens by itself if the error happens again. */
  async resolve(organizationId: string, errorId: string, userId: string): Promise<ErrorEventDetailDto> {
    const rows = await this.dataSource.query(
      `UPDATE "error_events" SET "resolved_at" = NOW(), "resolved_by" = $3
       WHERE "error_id" = $1 AND "organization_id" = $2 RETURNING "error_id"`,
      [errorId, organizationId, userId],
    );
    if (!rows.length) throw new NotFoundException('Error not found');
    return this.get(organizationId, errorId);
  }

  private flushKey(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(key);
    if (entry.extra > 0) this.track(this.write(entry.occurrence, entry.fingerprint, entry.extra));
  }

  private track(write: Promise<void>): void {
    this.inFlight.add(write);
    void write.finally(() => this.inFlight.delete(write));
  }

  private async write(o: ErrorOccurrence, fp: string, count: number): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO "error_events"
           ("fingerprint", "source", "organization_id", "library_id", "name", "message", "stack",
            "route", "status_code", "release", "count")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT ("fingerprint", (COALESCE("organization_id", '00000000-0000-0000-0000-000000000000'::uuid)))
         DO UPDATE SET
           "count" = "error_events"."count" + EXCLUDED."count",
           "last_seen" = NOW(),
           "message" = EXCLUDED."message",
           "stack" = COALESCE(EXCLUDED."stack", "error_events"."stack"),
           "route" = COALESCE(EXCLUDED."route", "error_events"."route"),
           "status_code" = COALESCE(EXCLUDED."status_code", "error_events"."status_code"),
           "release" = COALESCE(EXCLUDED."release", "error_events"."release"),
           "library_id" = COALESCE(EXCLUDED."library_id", "error_events"."library_id"),
           -- A resolved error that comes back is open again, and news again.
           "summarized_at" = CASE WHEN "error_events"."resolved_at" IS NULL THEN "error_events"."summarized_at" END,
           "resolved_at" = NULL,
           "resolved_by" = NULL`,
        [
          fp,
          o.source,
          o.organizationId ?? null,
          o.libraryId ?? null,
          o.name,
          o.message,
          o.stack ?? null,
          o.route ?? null,
          o.statusCode ?? null,
          o.release ?? null,
          count,
        ],
      );
    } catch (err) {
      // The control-plane database may be the thing that's failing; log and move on.
      this.logger.warn(`Could not save an error event: ${(err as Error)?.message}`);
    }
  }

  private toSummary(r: any): ErrorEventSummaryDto {
    return {
      errorId: r.error_id,
      source: r.source,
      name: r.name,
      message: r.message,
      route: r.route,
      libraryId: r.library_id,
      release: r.release,
      count: Number(r.count),
      firstSeen: new Date(r.first_seen).toISOString(),
      lastSeen: new Date(r.last_seen).toISOString(),
      resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    };
  }
}
