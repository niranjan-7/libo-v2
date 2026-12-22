import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { EventAttendeeDto, EventCheckInDto, EventsDto, EventSignupStatus, LibraryEventDto } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { inQuietHours } from '../circulation/loan-reminders.service';
import { familyOf, Person, requireSelfOrChild } from '../family/family-rules';
import { normalizeCardNumber } from '../library-card/library-card.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { sessionDates } from './event-dates';
import { CreateEventDto, EventCheckInRequestDto, SaveEventDto, UpdateEventDto } from './events.dto';

const REMIND_HOURS = 24;
const PAST_DAYS = 90;

interface EventRow {
  event_id: string;
  series_id: string | null;
  title: string;
  place: string;
  starts_at: Date;
  ends_at: Date;
  capacity: number | null;
  cancelled_at: Date | null;
}

/** "Fri, 12 Mar, 4:00 pm", in the library's time zone */
const when = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(at);

const hasStarted = (event: EventRow) => event.starts_at.getTime() <= Date.now();

/**
 * Events with sign-ups. A place that comes free goes to whoever has waited longest. Every change to an
 * event's list locks the event first, so its last place can't be given away twice.
 */
@Injectable()
export class EventsService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  /** What is coming up. Members see a cancelled event only if they were going. */
  async coming(organizationId: string, libraryId: string, userId: string, isStaff: boolean): Promise<EventsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const people = await familyOf(db, libraryId, userId);
    const events = await this.list(
      db.manager,
      people,
      `v."library_id" = $2 AND v."ends_at" > NOW() AND ($3 OR v."cancelled_at" IS NULL OR EXISTS (
         SELECT 1 FROM "event_signups" s WHERE s."event_id" = v."event_id" AND s."user_id" = ANY($1::uuid[])))
       ORDER BY v."starts_at", v."title" LIMIT 300`,
      [libraryId, isStaff],
    );
    return { events, people };
  }

  async past(organizationId: string, libraryId: string): Promise<LibraryEventDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.list(
      db.manager,
      [],
      `v."library_id" = $2 AND v."ends_at" <= NOW() AND v."ends_at" > NOW() - INTERVAL '${PAST_DAYS} days' ORDER BY v."starts_at" DESC LIMIT 300`,
      [libraryId],
    );
  }

  async create(organizationId: string, libraryId: string, staffUserId: string, dto: CreateEventDto): Promise<{ sessions: number }> {
    if (dto.repeat && !dto.sessions) throw new BadRequestException('Say how many sessions there are.');
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      const calendar = await loadLibraryCalendar(manager, libraryId);
      await this.check(manager, dto, calendar.timeZone);
      // A single event may well be on a closed day; the later ones of a series are left out then.
      const dates = dto.repeat
        ? sessionDates(dto.date, dto.repeat, dto.sessions!).filter((date, i) => i === 0 || !calendar.isClosed(date))
        : [dto.date];
      const rows = await manager.query(
        `INSERT INTO "events" ("library_id", "series_id", "kind", "title", "description", "place", "capacity", "audience", "book_id",
           "created_by_user_id", "starts_at", "ends_at")
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (d + $12::time) AT TIME ZONE $14, (d + $13::time) AT TIME ZONE $14
         FROM unnest($11::date[]) d RETURNING "event_id"`,
        [
          libraryId, dto.repeat ? randomUUID() : null, dto.kind, dto.title, dto.description, dto.place, dto.capacity, dto.audience, dto.bookId,
          staffUserId, dates, dto.startTime, dto.endTime, calendar.timeZone,
        ],
      );
      await this.log(manager, organizationId, libraryId, staffUserId, 'EVENT_CREATED', rows[0].event_id, { title: dto.title, dates });
      return { sessions: rows.length };
    });
  }

  /** Later sessions keep their own dates; everything else can go for them too. */
  async update(organizationId: string, libraryId: string, staffUserId: string, eventId: string, dto: UpdateEventDto): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { timeZone } = await loadLibraryCalendar(manager, libraryId);
      await this.check(manager, dto, timeZone);
      const before = await this.lock(manager, libraryId, eventId, dto.laterToo);
      const [after]: [EventRow[], number] = await manager.query(
        `UPDATE "events" v SET "kind" = $2, "title" = $3, "description" = $4, "place" = $5, "capacity" = $6, "audience" = $7, "book_id" = $8,
           "starts_at" = (n."day" + $11::time) AT TIME ZONE $13, "ends_at" = (n."day" + $12::time) AT TIME ZONE $13
         FROM (SELECT "event_id", CASE WHEN "event_id" = $9 THEN $10::date ELSE ("starts_at" AT TIME ZONE $13)::date END AS "day"
               FROM "events" WHERE "event_id" = ANY($1::uuid[])) n
         WHERE v."event_id" = n."event_id" RETURNING v.*`,
        [
          before.map((e) => e.event_id), dto.kind, dto.title, dto.description, dto.place, dto.capacity, dto.audience, dto.bookId,
          eventId, dto.date, dto.startTime, dto.endTime, timeZone,
        ],
      );
      const old = new Map(before.map((e) => [e.event_id, e]));
      const moved = after.filter(
        (e) => e.starts_at.getTime() !== old.get(e.event_id)!.starts_at.getTime() || e.place !== old.get(e.event_id)!.place,
      );
      await manager.query(`UPDATE "event_signups" SET "reminded_at" = NULL WHERE "event_id" = ANY($1::uuid[])`, [moved.map((e) => e.event_id)]);
      await this.tellEveryone(manager, organizationId, libraryId, moved, 'EVENT_CHANGED', (e, more) => ({
        title: `Changed: ${e.title}`,
        body: `"${e.title}" is now on ${when(e.starts_at, timeZone)}, at ${e.place}.${more ? ` ${more} later ${more === 1 ? 'session has' : 'sessions have'} changed too.` : ''}`,
      }));
      for (const event of after) await this.fillPlaces(manager, organizationId, libraryId, event, timeZone);
      await this.log(manager, organizationId, libraryId, staffUserId, 'EVENT_CHANGED', eventId, { ...dto });
    });
  }

  async cancel(organizationId: string, libraryId: string, staffUserId: string, eventId: string, laterToo: boolean): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const { timeZone } = await loadLibraryCalendar(manager, libraryId);
      const events = await this.lock(manager, libraryId, eventId, laterToo);
      await manager.query(`UPDATE "events" SET "cancelled_at" = NOW() WHERE "event_id" = ANY($1::uuid[])`, [events.map((e) => e.event_id)]);
      await this.tellEveryone(manager, organizationId, libraryId, events, 'EVENT_CANCELLED', (e, more) => ({
        title: `Cancelled: ${e.title}`,
        body: `"${e.title}" on ${when(e.starts_at, timeZone)} will not take place.${more ? ` ${more} later ${more === 1 ? 'session is' : 'sessions are'} cancelled too.` : ''}`,
      }));
      await this.log(manager, organizationId, libraryId, staffUserId, 'EVENT_CANCELLED', eventId, { sessions: events.length });
    });
  }

  /** Signs up the caller or a child of theirs; when it is full, they wait in line. */
  async signUp(
    organizationId: string, libraryId: string, callerId: string, eventId: string, userId: string, laterToo: boolean,
  ): Promise<{ going: number; waiting: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      await requireSelfOrChild(manager, libraryId, callerId, userId);
      const result = { going: 0, waiting: 0 };
      for (const event of await this.lock(manager, libraryId, eventId, laterToo)) {
        const status: EventSignupStatus = (await this.freePlaces(manager, event)) > 0 ? 'GOING' : 'WAITLISTED';
        const added = await manager.query(
          `INSERT INTO "event_signups" ("event_id", "user_id", "status") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1`,
          [event.event_id, userId, status],
        );
        if (added.length > 0) result[status === 'GOING' ? 'going' : 'waiting']++;
      }
      if (result.going + result.waiting === 0) throw new ConflictException('Already on the list.');
      return result;
    });
  }

  async withdraw(
    organizationId: string, libraryId: string, callerId: string, eventId: string, userId: string, laterToo: boolean,
  ): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      await requireSelfOrChild(manager, libraryId, callerId, userId);
      const { timeZone } = await loadLibraryCalendar(manager, libraryId);
      for (const event of await this.lock(manager, libraryId, eventId, laterToo)) {
        await manager.query(`DELETE FROM "event_signups" WHERE "event_id" = $1 AND "user_id" = $2`, [event.event_id, userId]);
        await this.fillPlaces(manager, organizationId, libraryId, event, timeZone);
      }
    });
  }

  async attendees(organizationId: string, libraryId: string, eventId: string): Promise<EventAttendeeDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await this.find(db.manager, libraryId, eventId);
    return db.query(
      `SELECT s."user_id" AS "userId", COALESCE(p."display_name", 'Library member') AS "name", s."status", s."attended_at" AS "attendedAt"
       FROM "event_signups" s LEFT JOIN "reader_profiles" p USING ("user_id")
       WHERE s."event_id" = $1 ORDER BY s."status", CASE WHEN s."status" = 'WAITLISTED' THEN s."signed_up_at" END, p."display_name"`,
      [eventId],
    );
  }

  /** At the door, from the list or by card. Whoever turns up without a place is let in by staff's own judgement. */
  async checkIn(
    organizationId: string, libraryId: string, eventId: string, { userId, cardNumber }: EventCheckInRequestDto,
  ): Promise<EventCheckInDto> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    return db.transaction(async (manager) => {
      const event = await this.find(manager, libraryId, eventId, 'FOR UPDATE');
      if (event.cancelled_at) throw new ConflictException('This event was cancelled.');
      const calendar = await loadLibraryCalendar(manager, libraryId);
      if (calendar.localDate(new Date()) < calendar.localDate(event.starts_at)) {
        throw new BadRequestException('People can be checked in on the day of the event.');
      }
      const [member] = await manager.query(
        `SELECT m."user_id" AS "userId", COALESCE(p."display_name", 'Library member') AS "name", s."status", s."attended_at" AS "attendedAt"
         FROM "library_memberships" m
         LEFT JOIN "reader_profiles" p USING ("user_id")
         LEFT JOIN "event_signups" s ON s."user_id" = m."user_id" AND s."event_id" = $2
         WHERE m."library_id" = $1 AND (m."user_id" = $3 OR m."card_number" = $4)`,
        [libraryId, eventId, userId ?? null, cardNumber ? normalizeCardNumber(cardNumber) : null],
      );
      if (!member) throw new NotFoundException(cardNumber ? 'No member of this library has that card number.' : 'This person is no longer a member.');
      if (member.attendedAt) throw new ConflictException(`${member.name} is already checked in.`);
      await manager.query(
        `INSERT INTO "event_signups" ("event_id", "user_id", "status", "attended_at") VALUES ($1, $2, 'GOING', NOW())
         ON CONFLICT ("event_id", "user_id") DO UPDATE SET "status" = 'GOING', "attended_at" = NOW()`,
        [eventId, member.userId],
      );
      return { name: member.name, walkIn: member.status !== 'GOING' };
    });
  }

  async undoCheckIn(organizationId: string, libraryId: string, eventId: string, userId: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await this.find(db.manager, libraryId, eventId);
    await db.query(`UPDATE "event_signups" SET "attended_at" = NULL WHERE "event_id" = $1 AND "user_id" = $2`, [eventId, userId]);
  }

  /**
   * One reminder the day before, at a decent hour. Who signed up within that last day knows already.
   * Also gives out places freed in another way than by withdrawing, such as a deleted account.
   */
  async sendReminders(organizationId: string, libraryId: string, now = new Date()): Promise<{ sent: number; quietHours: boolean }> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const { timeZone } = await loadLibraryCalendar(db, libraryId);
    if (inQuietHours(now, timeZone)) return { sent: 0, quietHours: true };
    return db.transaction(async (manager) => {
      const waitedFor: EventRow[] = await manager.query(
        `SELECT * FROM "events" v WHERE "library_id" = $1 AND "cancelled_at" IS NULL AND "starts_at" > $2
           AND EXISTS (SELECT 1 FROM "event_signups" s WHERE s."event_id" = v."event_id" AND s."status" = 'WAITLISTED')
         ORDER BY "event_id" FOR UPDATE`,
        [libraryId, now],
      );
      for (const event of waitedFor) await this.fillPlaces(manager, organizationId, libraryId, event, timeZone);

      const [due]: [{ user_id: string; event_id: string; title: string; place: string; starts_at: Date }[], number] = await manager.query(
        `UPDATE "event_signups" s SET "reminded_at" = $2 FROM "events" v
         WHERE v."event_id" = s."event_id" AND v."library_id" = $1 AND v."cancelled_at" IS NULL AND s."status" = 'GOING' AND s."reminded_at" IS NULL
           AND v."starts_at" > $2 AND v."starts_at" <= $2::timestamptz + INTERVAL '${REMIND_HOURS} hours'
           AND s."signed_up_at" < v."starts_at" - INTERVAL '${REMIND_HOURS} hours'
         RETURNING s."user_id", v."event_id", v."title", v."place", v."starts_at"`,
        [libraryId, now],
      );
      for (const e of due) {
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: e.user_id,
            libraryId,
            eventType: 'EVENT_REMINDER',
            title: `Coming up: ${e.title}`,
            body: `"${e.title}" is on ${when(e.starts_at, timeZone)}, at ${e.place}. If you can't come, please give your place back under Events.`,
            dedupeKey: `event-reminder:${e.event_id}:${e.user_id}:${e.starts_at.toISOString()}`,
            payload: { eventId: e.event_id },
          },
          manager,
        );
      }
      return { sent: due.length, quietHours: false };
    });
  }

  private async list(manager: EntityManager, people: Person[], where: string, params: unknown[]): Promise<LibraryEventDto[]> {
    return manager.query(
      `SELECT v."event_id" AS "eventId", v."series_id" AS "seriesId", v."kind", v."title", v."description", v."place",
              v."starts_at" AS "startsAt", v."ends_at" AS "endsAt", v."capacity", v."audience", v."cancelled_at" IS NOT NULL AS "cancelled",
              (SELECT COUNT(*)::int FROM "event_signups" s WHERE s."event_id" = v."event_id" AND s."status" = 'GOING') AS "going",
              (SELECT COUNT(*)::int FROM "event_signups" s WHERE s."event_id" = v."event_id" AND s."status" = 'WAITLISTED') AS "waiting",
              (SELECT jsonb_build_object('bookId', b."book_id", 'title', b."title") FROM "books" b WHERE b."book_id" = v."book_id") AS "book",
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'userId', s."user_id", 'name', COALESCE(p."display_name", 'Library member'), 'status', s."status",
                  'waitingPosition', CASE WHEN s."status" = 'WAITLISTED' THEN (
                    SELECT COUNT(*) FROM "event_signups" q
                    WHERE q."event_id" = s."event_id" AND q."status" = 'WAITLISTED' AND q."signed_up_at" <= s."signed_up_at") END
                ) ORDER BY array_position($1::uuid[], s."user_id"))
                FROM "event_signups" s LEFT JOIN "reader_profiles" p USING ("user_id")
                WHERE s."event_id" = v."event_id" AND s."user_id" = ANY($1::uuid[])), '[]') AS "mine"
       FROM "events" v WHERE ${where}`,
      [people.map((p) => p.userId), ...params],
    );
  }

  private async check(manager: EntityManager, dto: SaveEventDto, timeZone: string) {
    if (dto.endTime <= dto.startTime) throw new BadRequestException('The event has to end after it starts, on the same day.');
    const [{ past }] = await manager.query(`SELECT ($1::date + $2::time) AT TIME ZONE $3 <= NOW() AS "past"`, [dto.date, dto.startTime, timeZone]);
    if (past) throw new BadRequestException('Choose a time that is still to come.');
    if (dto.bookId) {
      const [book] = await manager.query(`SELECT 1 FROM "books" WHERE "book_id" = $1`, [dto.bookId]);
      if (!book) throw new BadRequestException('That book is not in the catalog.');
    }
  }

  private async find(manager: EntityManager, libraryId: string, eventId: string, lock = ''): Promise<EventRow> {
    const [event] = await manager.query(`SELECT * FROM "events" WHERE "library_id" = $1 AND "event_id" = $2 ${lock}`, [libraryId, eventId]);
    if (!event) throw new NotFoundException('That event is gone.');
    return event;
  }

  /** An event that is still to come, and with `laterToo` the rest of its series, soonest first. Always locked in one order. */
  private async lock(manager: EntityManager, libraryId: string, eventId: string, laterToo: boolean): Promise<EventRow[]> {
    const event = await this.find(manager, libraryId, eventId);
    const events: EventRow[] = await manager.query(
      `SELECT * FROM "events" WHERE "cancelled_at" IS NULL
         AND ("event_id" = $1 OR ($2 AND "series_id" = $3 AND "starts_at" >= $4)) ORDER BY "event_id" FOR UPDATE`,
      [eventId, laterToo, event.series_id, event.starts_at],
    );
    const own = events.find((e) => e.event_id === eventId);
    if (!own) throw new ConflictException('This event was cancelled.');
    if (hasStarted(own)) throw new ConflictException('This event has already started.');
    return events.sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime());
  }

  private async freePlaces(manager: EntityManager, event: EventRow): Promise<number> {
    if (event.capacity === null) return Infinity;
    const [{ going }] = await manager.query(
      `SELECT COUNT(*)::int AS "going" FROM "event_signups" WHERE "event_id" = $1 AND "status" = 'GOING'`,
      [event.event_id],
    );
    return event.capacity - going;
  }

  /** Gives free places to those who have waited longest. The event must be locked. */
  private async fillPlaces(manager: EntityManager, organizationId: string, libraryId: string, event: EventRow, timeZone: string) {
    const free = await this.freePlaces(manager, event);
    if (free <= 0) return;
    const [lucky]: [{ user_id: string }[], number] = await manager.query(
      `UPDATE "event_signups" SET "status" = 'GOING' WHERE "event_id" = $1 AND "user_id" IN (
         SELECT "user_id" FROM "event_signups" WHERE "event_id" = $1 AND "status" = 'WAITLISTED' ORDER BY "signed_up_at" LIMIT $2)
       RETURNING "user_id"`,
      [event.event_id, Number.isFinite(free) ? free : null],
    );
    for (const { user_id: userId } of lucky) {
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId,
          libraryId,
          eventType: 'EVENT_PLACE_FREE',
          title: `You have a place: ${event.title}`,
          body: `A place came free, and you're now on the list for "${event.title}" on ${when(event.starts_at, timeZone)}, at ${event.place}. If you can't come, please give it back under Events.`,
          dedupeKey: `event-place:${event.event_id}:${userId}:${randomUUID()}`,
          payload: { eventId: event.event_id },
        },
        manager,
      );
    }
  }

  /** One message per person, about the first of these events they signed up for. */
  private async tellEveryone(
    manager: EntityManager,
    organizationId: string,
    libraryId: string,
    events: EventRow[],
    eventType: string,
    message: (event: EventRow, more: number) => { title: string; body: string },
  ) {
    const signups: { user_id: string; event_id: string }[] = await manager.query(
      `SELECT s."user_id", s."event_id" FROM "event_signups" s JOIN "events" v USING ("event_id")
       WHERE s."event_id" = ANY($1::uuid[]) ORDER BY v."starts_at"`,
      [events.map((e) => e.event_id)],
    );
    const byUser = new Map<string, string[]>();
    for (const s of signups) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s.event_id]);
    for (const [userId, [first, ...more]] of byUser) {
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId,
          libraryId,
          eventType,
          ...message(events.find((e) => e.event_id === first)!, more.length),
          dedupeKey: `${eventType}:${first}:${userId}:${randomUUID()}`,
          payload: { eventId: first },
        },
        manager,
      );
    }
  }

  private log(
    manager: EntityManager, organizationId: string, libraryId: string, actorUserId: string, action: string, id: string, newValue: object,
  ) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'EVENT', entityId: id, newValue }, manager);
  }
}
