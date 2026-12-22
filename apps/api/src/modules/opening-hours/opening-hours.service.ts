import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OpeningHoursDto, UpdateOpeningHoursResponse } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { addDays, LibraryCalendar, loadLibraryCalendar, StoredOpeningHours } from './library-calendar';
import { cleanOpeningHours, UpdateOpeningHoursDto } from './opening-hours.dto';

/** A library's weekly hours and holidays, and moving due dates off days that become closed. */
@Injectable()
export class OpeningHoursService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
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
      const movedLoans = await this.moveDueDates(manager, libraryId, calendar, now);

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
   */
  private async moveDueDates(
    manager: EntityManager,
    libraryId: string,
    calendar: LibraryCalendar,
    now: Date,
  ): Promise<number> {
    const today = calendar.localDate(now);
    const loans: { loan_id: string; due_at: Date }[] = await manager.query(
      `SELECT "loan_id", "due_at" FROM "loans"
       WHERE "library_id" = $1 AND "status" IN ('ACTIVE', 'OVERDUE')
         AND "due_at" > $2::timestamptz - INTERVAL '25 hours'
       FOR UPDATE`,
      [libraryId, now.toISOString()],
    );
    const moves = loans
      .map((l) => ({ id: l.loan_id, from: new Date(l.due_at) }))
      .filter(({ from }) => calendar.localDate(from) >= today && calendar.isClosed(calendar.localDate(from)))
      .map(({ id, from }) => ({ id, to: calendar.nextOpen(from).toISOString() }));
    if (moves.length > 0) {
      await manager.query(
        `UPDATE "loans" l SET "due_at" = m."due_at", "status" = 'ACTIVE'
         FROM (SELECT UNNEST($1::uuid[]) AS "loan_id", UNNEST($2::timestamptz[]) AS "due_at") m
         WHERE l."loan_id" = m."loan_id"`,
        [moves.map((m) => m.id), moves.map((m) => m.to)],
      );
    }
    return moves.length;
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
