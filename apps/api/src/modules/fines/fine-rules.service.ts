import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { FineEventDto, FineRulesDto, FineRulesResponse } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { CreateFineEventDto, UpdateFineRulesDto } from './dto/fine-rules.dto';
import { startAmnesties } from './fine-events';
import { loadFineRules, rulesOn } from './fine-rules';

/** How a library charges for late books, and its amnesties and "read your fines away" events. */
@Injectable()
export class FineRulesService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getRules(organizationId: string, libraryId: string): Promise<FineRulesResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.readRules(tenantDs.manager, libraryId);
  }

  async updateRules(organizationId: string, libraryId: string, actorUserId: string, dto: UpdateFineRulesDto) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      await this.lock(manager, libraryId);
      const today = await this.today(manager, libraryId);
      const stored = await loadFineRules(manager, libraryId);
      const rules: FineRulesDto = {
        gracePeriodDays: dto.gracePeriodDays,
        maxPerLoan: dto.maxPerLoan ?? null,
        capAtReplacementCost: dto.capAtReplacementCost,
        formatRates: dto.formatRates.map(({ format, dailyRate }) => ({ format, dailyRate })),
        planRates: await this.planRates(manager, libraryId, dto.planRates ?? rulesOn(stored, today).planRates),
      };
      const versions = [...stored.versions.filter((v) => v.effectiveFrom < today), { effectiveFrom: today, rules }];
      await manager.query(
        `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at")
         VALUES ($1, 'fine_rules', $2, $3, NOW())
         ON CONFLICT ("library_id", "setting_key")
         DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
        [libraryId, JSON.stringify({ versions }), actorUserId],
      );
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'UPDATE_FINE_RULES',
          entityType: 'LIBRARY',
          entityId: libraryId,
          oldValue: { ...rulesOn(stored, today) },
          newValue: { ...rules },
        },
        manager,
      );
      return this.readRules(manager, libraryId);
    });
  }

  async listEvents(organizationId: string, libraryId: string): Promise<FineEventDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return this.readEvents(tenantDs.manager, libraryId);
  }

  async createEvent(organizationId: string, libraryId: string, actorUserId: string, dto: CreateFineEventDto) {
    if (dto.endsOn < dto.startsOn) throw new BadRequestException('The last day is before the first day.');
    for (const day of [dto.startsOn, dto.endsOn]) {
      if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
        throw new BadRequestException(`"${day}" is not a real date.`);
      }
    }
    const readAway = dto.kind === 'READ_AWAY';
    if (readAway && (!dto.amountPerBook || !dto.maxPerReader)) {
      throw new BadRequestException('Say how much each book takes off, and the most each reader can earn.');
    }
    if (readAway && dto.maxPerReader! < dto.amountPerBook!) {
      throw new BadRequestException("The limit per reader can't be less than what one book takes off.");
    }
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      await this.lock(manager, libraryId);
      const today = await this.today(manager, libraryId);
      if (dto.startsOn < today) throw new BadRequestException('The event must start today or later.');
      const [clash] = await manager.query(
        `SELECT "name" FROM "fine_events"
         WHERE "library_id" = $1 AND "kind" = $2 AND "cancelled_on" IS NULL AND "starts_on" <= $4 AND "ends_on" >= $3`,
        [libraryId, dto.kind, dto.startsOn, dto.endsOn],
      );
      if (clash) throw new ConflictException(`These days overlap with "${clash.name}".`);

      const [{ event_id: eventId }] = await manager.query(
        `INSERT INTO "fine_events" ("library_id", "kind", "name", "starts_on", "ends_on", "waive_up_to",
                                    "amount_per_book", "max_per_reader", "created_by_user_id")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING "event_id"`,
        [
          libraryId, dto.kind, dto.name, dto.startsOn, dto.endsOn,
          readAway ? null : dto.waiveUpTo || null,
          readAway ? dto.amountPerBook : null,
          readAway ? dto.maxPerReader : null,
          actorUserId,
        ],
      );
      await this.auditService.log(
        organizationId,
        {
          libraryId, actorUserId, action: 'CREATE_FINE_EVENT', entityType: 'FINE_EVENT', entityId: eventId, newValue: { ...dto },
        },
        manager,
      );
      // One that starts later is picked up by the daily fines run.
      await startAmnesties(
        { audit: this.auditService, notifications: this.notificationsService }, manager, organizationId, libraryId, today,
      );
      return (await this.readEvents(manager, libraryId)).find((e) => e.eventId === eventId)!;
    });
  }

  /** Days it already covered stay free of fines, and what it waived stays waived. */
  async cancelEvent(organizationId: string, libraryId: string, actorUserId: string, eventId: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const today = await this.today(manager, libraryId);
      const [event] = await manager.query(
        `SELECT "name", "cancelled_on", "ends_on"::text AS "ends_on" FROM "fine_events"
         WHERE "library_id" = $1 AND "event_id" = $2 FOR UPDATE`,
        [libraryId, eventId],
      );
      if (!event) throw new NotFoundException('That event no longer exists.');
      if (event.cancelled_on || event.ends_on < today) throw new ConflictException('This event is already over.');
      await manager.query(`UPDATE "fine_events" SET "cancelled_on" = $2 WHERE "event_id" = $1`, [eventId, today]);
      await this.auditService.log(
        organizationId,
        {
          libraryId, actorUserId, action: 'CANCEL_FINE_EVENT', entityType: 'FINE_EVENT', entityId: eventId,
          newValue: { name: event.name },
        },
        manager,
      );
      return { cancelled: true };
    });
  }

  private async readRules(manager: EntityManager, libraryId: string): Promise<FineRulesResponse> {
    const today = await this.today(manager, libraryId);
    const formats = await manager.query(
      `SELECT DISTINCT e."format" FROM "book_editions" e
       JOIN "book_copies" c ON c."edition_id" = e."edition_id"
       WHERE c."library_id" = $1 AND e."format" IS NOT NULL ORDER BY e."format"`,
      [libraryId],
    );
    const plans = await manager.query(
      `SELECT p."plan_id" AS "planId", p."name" FROM "membership_plans" p
       WHERE p."library_id" = $1 AND (p."active" OR EXISTS (SELECT 1 FROM "library_memberships" m WHERE m."plan_id" = p."plan_id"))
       ORDER BY p."active" DESC, p."name"`,
      [libraryId],
    );
    return { ...rulesOn(await loadFineRules(manager, libraryId), today), formats: formats.map((f: any) => f.format), plans };
  }

  /** Leaves out plans that are gone, and those that charge the usual fine anyway. */
  private async planRates(manager: EntityManager, libraryId: string, rates: FineRulesDto['planRates']): Promise<FineRulesDto['planRates']> {
    const plans = await manager.query(`SELECT "plan_id" AS "id" FROM "membership_plans" WHERE "library_id" = $1`, [libraryId]);
    const known = new Set(plans.map((p: any) => p.id));
    return rates.filter((r) => r.percent !== 100 && known.has(r.planId)).map(({ planId, percent }) => ({ planId, percent }));
  }

  private async readEvents(manager: EntityManager, libraryId: string): Promise<FineEventDto[]> {
    const today = await this.today(manager, libraryId);
    return manager.query(
      `SELECT "event_id" AS "eventId", "kind", "name", "starts_on"::text AS "startsOn", "ends_on"::text AS "endsOn",
              "waive_up_to"::float AS "waiveUpTo", "amount_per_book"::float AS "amountPerBook",
              "max_per_reader"::float AS "maxPerReader",
              CASE WHEN "cancelled_on" IS NOT NULL THEN 'CANCELLED' WHEN "starts_on" > $2::date THEN 'UPCOMING'
                   WHEN "ends_on" < $2::date THEN 'ENDED' ELSE 'ACTIVE' END AS "status"
       FROM "fine_events" WHERE "library_id" = $1 ORDER BY "starts_on" DESC, "created_at" DESC LIMIT 50`,
      [libraryId, today],
    );
  }

  private async today(manager: EntityManager, libraryId: string): Promise<string> {
    return (await loadLibraryCalendar(manager, libraryId)).localDate(new Date());
  }

  /** One change to a library's fine rules or events at a time. */
  private lock(manager: EntityManager, libraryId: string) {
    return manager.query(`SELECT pg_advisory_xact_lock(hashtext('fine_rules:' || $1))`, [libraryId]);
  }
}
