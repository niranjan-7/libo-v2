import { Injectable, Optional } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OpeningHoursDto, UpdateOpeningHoursResponse } from '@library/contracts';
import { formatLibraryDate } from '../../common/library-date';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { addDays, LibraryCalendar, loadLibraryCalendar, StoredOpeningHours } from './library-calendar';
import { cleanOpeningHours, UpdateOpeningHoursDto } from './opening-hours.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A library's weekly hours and holidays, and moving due dates off days that become closed. */
@Injectable()
export class OpeningHoursService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  async get(organizationId: string, libraryId: string): Promise<OpeningHoursDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return describe(await loadLibraryCalendar(tenantDs, libraryId));
  }

  async update(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    dto: UpdateOpeningHoursDto,
    now = new Date(),
  ): Promise<UpdateOpeningHoursResponse> {
    const { weekly, closures } = cleanOpeningHours(dto);
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // One save at a time per library, so neither overwrites the other's history.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('opening_hours:' || $1))`, [libraryId]);
      const existing = await loadLibraryCalendar(manager, libraryId);
      const today = existing.localDate(now);
      // Every version is kept: dropping one would open its closed days to fines after the fact.
      const versions = [
        ...existing.versions.filter((v) => v.effectiveFrom < today),
        { effectiveFrom: today, weekly, closures },
      ];
      const stored: StoredOpeningHours = { versions };

      await manager.query(
        `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at")
         VALUES ($1, 'opening_hours', $2, $3, NOW())
         ON CONFLICT ("library_id", "setting_key")
         DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
        [libraryId, JSON.stringify(stored), actorUserId],
      );

      const calendar = new LibraryCalendar(stored, existing.timeZone);
      const movedLoans = await this.moveDueDates(manager, organizationId, libraryId, calendar, now);
      await this.movePickupDeadlines(manager, libraryId, calendar, now);

      const previous = existing.current;
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'UPDATE_OPENING_HOURS',
          entityType: 'LIBRARY',
          entityId: libraryId,
          oldValue: previous ? { weekly: previous.weekly, closures: previous.closures } : null,
          newValue: { weekly, closures, movedLoans },
        },
        manager,
      );

      return { ...describe(calendar, now), movedLoans };
    });
  }

  /**
   * Loans due today or later on a day that is now closed move to the next open day.
   * Loans due earlier today are included, so an emergency closure covers them.
   * Loans that were moved for a closure that is now gone move back, but never to
   * today or earlier, and the reader is told their book is due sooner.
   */
  private async moveDueDates(
    manager: EntityManager,
    organizationId: string,
    libraryId: string,
    calendar: LibraryCalendar,
    now: Date,
  ): Promise<number> {
    const today = calendar.localDate(now);
    const loans: { loan_id: string; due_at: Date; intended_due_at: Date | null; reader_user_id: string }[] = await manager.query(
      `SELECT "loan_id", "due_at", "intended_due_at", "reader_user_id" FROM "loans"
       WHERE "library_id" = $1 AND "status" IN ('ACTIVE', 'OVERDUE')
         AND "due_at" > $2::timestamptz - INTERVAL '25 hours'
       FOR UPDATE`,
      [libraryId, now.toISOString()],
    );
    const moves = loans
      .map((l) => {
        const from = new Date(l.due_at);
        const intended = l.intended_due_at ? new Date(l.intended_due_at) : from;
        let earliest = intended < from ? intended : from;
        while (calendar.localDate(earliest) <= today) earliest = new Date(earliest.getTime() + DAY_MS);
        return { id: l.loan_id, readerUserId: l.reader_user_id, from, target: calendar.nextOpen(earliest) };
      })
      .filter(({ from, target }) => {
        const due = calendar.localDate(from);
        return due >= today && (calendar.isClosed(due) || calendar.localDate(target) < due);
      })
      .map((m) => ({ ...m, to: m.target.toISOString() }));
    if (moves.length > 0) {
      await manager.query(
        `UPDATE "loans" l SET "due_at" = m."due_at", "status" = 'ACTIVE'
         FROM (SELECT UNNEST($1::uuid[]) AS "loan_id", UNNEST($2::timestamptz[]) AS "due_at") m
         WHERE l."loan_id" = m."loan_id"`,
        [moves.map((m) => m.id), moves.map((m) => m.to)],
      );
    }
    for (const { id, readerUserId, from, target, to } of moves) {
      if (target >= from) continue;
      const [book] = await manager.query(
        `SELECT b."title" FROM "loans" l
         JOIN "book_copies" c ON c."copy_id" = l."copy_id"
         JOIN "book_editions" e ON e."edition_id" = c."edition_id"
         JOIN "books" b ON b."book_id" = e."book_id" WHERE l."loan_id" = $1`,
        [id],
      );
      await this.notificationsService?.createNotification(
        organizationId,
        {
          userId: readerUserId,
          libraryId,
          eventType: 'LOAN_DUE_DATE_CHANGED',
          title: `Due sooner: ${book.title}`,
          body: `The library's opening days have changed. "${book.title}" is now due on ${formatLibraryDate(target, calendar.timeZone)}.`,
          dedupeKey: `notif-due-moved-${id}-${now.toISOString()}`,
          payload: { loanId: id, dueAt: to },
        },
        manager,
      );
    }
    return moves.length;
  }

  /** Holds that would run out on a day that is now closed get until the next open day. */
  private async movePickupDeadlines(manager: EntityManager, libraryId: string, calendar: LibraryCalendar, now: Date) {
    const holds = await manager.query(
      `SELECT "reservation_id", "pickup_deadline_at" FROM "reservations"
       WHERE "library_id" = $1 AND "status" = 'READY_FOR_PICKUP' AND "pickup_deadline_at" > $2 FOR UPDATE`,
      [libraryId, now.toISOString()],
    );
    for (const hold of holds) {
      const deadline = new Date(hold.pickup_deadline_at);
      if (!calendar.isClosed(calendar.localDate(deadline))) continue;
      await manager.query(`UPDATE "reservations" SET "pickup_deadline_at" = $2 WHERE "reservation_id" = $1`, [
        hold.reservation_id,
        calendar.nextOpen(deadline).toISOString(),
      ]);
    }
  }
}

function describe(calendar: LibraryCalendar, now = new Date()): OpeningHoursDto {
  const today = calendar.localDate(now);
  const current = calendar.current;
  return {
    configured: current !== null,
    timezone: calendar.timeZone,
    weekly: current?.weekly ?? [],
    closures: current?.closures ?? [],
    nextDays: current ? Array.from({ length: 7 }, (_, i) => calendar.day(addDays(today, i))) : [],
  };
}
