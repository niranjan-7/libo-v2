import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { ShiftsDto, VolunteerHoursDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { hasGuardian } from '../family/family-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { SaveShiftDto, ShiftPersonAnswerDto } from './shifts.dto';

/** Staff still see shifts this long after, to confirm who came. */
const PAST_DAYS = 60;
const HOURS = `SELECT u."user_id" AS "userId", COALESCE(p."display_name", 'Library member') AS "name", COUNT(*)::int AS "shifts",
    ROUND(SUM(EXTRACT(EPOCH FROM s."ends_at" - s."starts_at")) / 3600, 1)::float AS "hours", MIN(s."starts_at") AS "from", MAX(s."ends_at") AS "to"
  FROM "shift_signups" u JOIN "volunteer_shifts" s USING ("shift_id") LEFT JOIN "reader_profiles" p USING ("user_id")
  WHERE s."library_id" = $1 AND u."attended"`;

interface ShiftRow {
  shift_id: string;
  title: string;
  starts_at: Date;
  places: number;
}

/** Desk shifts for volunteers. Staff say yes to each, and afterwards who came; that makes the hours. */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async list(organizationId: string, libraryId: string, userId: string, isStaff: boolean): Promise<ShiftsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const shifts = await db.query(
      `SELECT s."shift_id" AS "shiftId", s."title", s."notes", s."starts_at" AS "startsAt", s."ends_at" AS "endsAt", s."places",
              s."cancelled_at" IS NOT NULL AS "cancelled",
              (SELECT COUNT(*)::int FROM "shift_signups" u WHERE u."shift_id" = s."shift_id" AND u."status" = 'APPROVED') AS "approved",
              (SELECT u."status" FROM "shift_signups" u WHERE u."shift_id" = s."shift_id" AND u."user_id" = $2) AS "mine"
              ${isStaff ? `, COALESCE((SELECT jsonb_agg(jsonb_build_object('userId', u."user_id", 'name', COALESCE(p."display_name", 'Library member'),
                   'status', u."status", 'attended', u."attended") ORDER BY u."created_at")
                 FROM "shift_signups" u LEFT JOIN "reader_profiles" p USING ("user_id") WHERE u."shift_id" = s."shift_id"), '[]') AS "people"` : ''}
       FROM "volunteer_shifts" s
       WHERE s."library_id" = $1 AND ${
         isStaff
           ? `s."cancelled_at" IS NULL AND s."ends_at" > NOW() - INTERVAL '${PAST_DAYS} days'`
           : `s."ends_at" > NOW() AND (s."cancelled_at" IS NULL OR EXISTS (
                SELECT 1 FROM "shift_signups" u WHERE u."shift_id" = s."shift_id" AND u."user_id" = $2 AND u."status" <> 'DECLINED'))`
       }
       ORDER BY s."ends_at" <= NOW(), CASE WHEN s."ends_at" > NOW() THEN s."starts_at" END, s."starts_at" DESC LIMIT 200`,
      [libraryId, userId],
    );
    const [myHours] = await db.query(`${HOURS} AND u."user_id" = $2 GROUP BY u."user_id", p."display_name"`, [libraryId, userId]);
    return { shifts, myHours: myHours ?? null };
  }

  /** Everyone's hours, for certificates. */
  async volunteers(organizationId: string, libraryId: string): Promise<VolunteerHoursDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.query(`${HOURS} GROUP BY u."user_id", p."display_name" ORDER BY "hours" DESC, "name"`, [libraryId]);
  }

  async create(organizationId: string, libraryId: string, staffUserId: string, dto: SaveShiftDto): Promise<{ shiftId: string }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      const timeZone = await this.check(manager, libraryId, dto);
      const [{ id }] = await manager.query(
        `INSERT INTO "volunteer_shifts" ("library_id", "title", "notes", "places", "starts_at", "ends_at", "created_by_user_id")
         VALUES ($1, $2, $3, $4, ($5::date + $6::time) AT TIME ZONE $8, ($5::date + $7::time) AT TIME ZONE $8, $9) RETURNING "shift_id" AS "id"`,
        [libraryId, dto.title, dto.notes, dto.places, dto.date, dto.startTime, dto.endTime, timeZone, staffUserId],
      );
      await this.log(manager, organizationId, libraryId, staffUserId, 'SHIFT_CREATED', id, { title: dto.title, date: dto.date });
      return { shiftId: id };
    });
  }

  async cancel(organizationId: string, libraryId: string, staffUserId: string, shiftId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const shift = await this.lock(manager, libraryId, shiftId);
      if (shift.starts_at <= new Date()) throw new ConflictException('This shift has already begun.');
      await manager.query(`UPDATE "volunteer_shifts" SET "cancelled_at" = NOW() WHERE "shift_id" = $1`, [shiftId]);
      const people = await manager.query(`SELECT "user_id" FROM "shift_signups" WHERE "shift_id" = $1 AND "status" <> 'DECLINED'`, [shiftId]);
      for (const { user_id: userId } of people) {
        await this.tell(manager, organizationId, libraryId, shift, userId, 'SHIFT_CANCELLED', `Cancelled: ${shift.title}`, 'will not take place. Thank you for offering.');
      }
      await this.log(manager, organizationId, libraryId, staffUserId, 'SHIFT_CANCELLED', shiftId, { title: shift.title });
    });
  }

  async ask(organizationId: string, libraryId: string, userId: string, shiftId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const shift = await this.lock(manager, libraryId, shiftId);
      if (shift.starts_at <= new Date()) throw new ConflictException('This shift has already begun.');
      if (await hasGuardian(manager, userId)) throw new ForbiddenException('Volunteers have to be 18, or ask at the desk with a parent.');
      if ((await this.approved(manager, shiftId)) >= shift.places) throw new ConflictException('This shift has all the people it needs.');
      const added = await manager.query(`INSERT INTO "shift_signups" ("shift_id", "user_id") VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`, [shiftId, userId]);
      if (added.length === 0) throw new ConflictException('You have already asked for this shift.');
    });
  }

  async withdraw(organizationId: string, libraryId: string, userId: string, shiftId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const shift = await this.lock(manager, libraryId, shiftId);
      if (shift.starts_at <= new Date()) throw new ConflictException('This shift has already begun.');
      // A declined one stays, so the same person can't just ask again.
      await manager.query(`DELETE FROM "shift_signups" WHERE "shift_id" = $1 AND "user_id" = $2 AND "status" <> 'DECLINED'`, [shiftId, userId]);
    });
  }

  async answer(
    organizationId: string, libraryId: string, staffUserId: string, shiftId: string, userId: string, { status, attended }: ShiftPersonAnswerDto,
  ): Promise<void> {
    if ((status === undefined) === (attended === undefined)) throw new BadRequestException('Say yes or no to them, or whether they came.');
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const shift = await this.lock(manager, libraryId, shiftId);
      const [person] = await manager.query(`SELECT "status" FROM "shift_signups" WHERE "shift_id" = $1 AND "user_id" = $2`, [shiftId, userId]);
      if (!person) throw new NotFoundException('This person is no longer on the list.');
      if (attended !== undefined) {
        if (person.status !== 'APPROVED') throw new ConflictException('Say yes to this person first.');
        if (shift.starts_at > new Date()) throw new ConflictException("This shift hasn't begun yet.");
        if (userId === staffUserId) throw new ForbiddenException("You can't confirm your own hours. Ask a colleague.");
        await manager.query(`UPDATE "shift_signups" SET "attended" = $3 WHERE "shift_id" = $1 AND "user_id" = $2`, [shiftId, userId, attended]);
      } else if (person.status !== status) {
        if (status === 'APPROVED' && (await this.approved(manager, shiftId)) >= shift.places) {
          throw new ConflictException('This shift has all the people it needs.');
        }
        await manager.query(`UPDATE "shift_signups" SET "status" = $3, "attended" = NULL WHERE "shift_id" = $1 AND "user_id" = $2`, [shiftId, userId, status]);
        await (status === 'APPROVED'
          ? this.tell(manager, organizationId, libraryId, shift, userId, 'SHIFT_APPROVED', `You're on: ${shift.title}`, 'is yours. Thank you! If you can\'t come, please say so under Volunteering.')
          : this.tell(manager, organizationId, libraryId, shift, userId, 'SHIFT_DECLINED', `Not needed this time: ${shift.title}`, 'has enough people. Thank you for offering.'));
      }
      await this.log(manager, organizationId, libraryId, staffUserId, 'SHIFT_PERSON_ANSWERED', shiftId, { userId, status, attended });
    });
  }

  private async approved(manager: EntityManager, shiftId: string): Promise<number> {
    const [{ count }] = await manager.query(`SELECT COUNT(*)::int AS "count" FROM "shift_signups" WHERE "shift_id" = $1 AND "status" = 'APPROVED'`, [shiftId]);
    return count;
  }

  private async lock(manager: EntityManager, libraryId: string, shiftId: string): Promise<ShiftRow> {
    const [shift] = await manager.query(
      `SELECT * FROM "volunteer_shifts" WHERE "library_id" = $1 AND "shift_id" = $2 AND "cancelled_at" IS NULL FOR UPDATE`,
      [libraryId, shiftId],
    );
    if (!shift) throw new NotFoundException('That shift is gone.');
    return shift;
  }

  private async check(manager: EntityManager, libraryId: string, dto: SaveShiftDto): Promise<string> {
    if (dto.endTime <= dto.startTime) throw new BadRequestException('The shift has to end after it starts, on the same day.');
    const { timeZone } = await loadLibraryCalendar(manager, libraryId);
    const [{ past }] = await manager.query(`SELECT ($1::date + $2::time) AT TIME ZONE $3 <= NOW() AS "past"`, [dto.date, dto.startTime, timeZone]);
    if (past) throw new BadRequestException('Choose a time that is still to come.');
    return timeZone;
  }

  private async tell(
    manager: EntityManager, organizationId: string, libraryId: string, shift: ShiftRow, userId: string, eventType: string, title: string, news: string,
  ) {
    const { timeZone } = await loadLibraryCalendar(manager, libraryId);
    const when = new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    await this.notificationsService.createNotification(
      organizationId,
      {
        userId, libraryId, eventType, title,
        body: `The shift "${shift.title}" on ${when.format(shift.starts_at)} ${news}`,
        dedupeKey: `${eventType}:${shift.shift_id}:${userId}:${randomUUID()}`,
        payload: { shiftId: shift.shift_id },
      },
      manager,
    );
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, id: string, newValue: object,
  ) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'SHIFT', entityId: id, newValue }, manager);
  }
}
