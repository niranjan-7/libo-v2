import {
  BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { OrgRole, SeatRoom, SeatsDto, SeatSettings } from '@library/contracts';
import { DataSource } from 'typeorm';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { LibraryCalendar, loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const SETTING = 'seat_rooms';

export class SeatRoomDto implements SeatRoom {
  @IsUUID()
  roomId!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Give every room a name.' })
  @MaxLength(60)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(5000)
  seats!: number;
}

export class SeatSettingsDto implements SeatSettings {
  @IsBoolean()
  enabled!: boolean;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SeatRoomDto)
  rooms!: SeatRoomDto[];
}

export class SeatChangeDto {
  @IsIn([1, -1])
  change!: 1 | -1;
}

/** Whether the library is still open, for days with opening hours. Without any, it counts as open. */
export function stillOpen(calendar: LibraryCalendar, now: Date): boolean {
  const today = calendar.localDate(now);
  if (calendar.isClosed(today)) return false;
  const { hours } = calendar.day(today);
  if (!hours) return true;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: calendar.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  return time < hours.closesAt;
}

/** How full each room is. Counts belong to a day and stop counting at closing time, so there is nothing to reset. */
@Controller('organizations/:orgId/libraries/:libraryId/seats')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class SeatsController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async get(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<SeatsDto> {
    return this.current(await this.tenantConnectionService.getTenantConnection(org), lib);
  }

  @Put('settings')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async save(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SeatSettingsDto,
  ): Promise<SeatsDto> {
    if (dto.enabled && dto.rooms.length === 0) throw new BadRequestException('Add a room first.');
    if (new Set(dto.rooms.map((r) => r.roomId)).size !== dto.rooms.length) throw new BadRequestException('A room is in the list twice.');
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const value = { enabled: dto.enabled, rooms: dto.rooms.map(({ roomId, name, seats }) => ({ roomId, name, seats })) };
    await db.query(
      `INSERT INTO "library_settings" ("library_id", "setting_key", "value", "updated_by_user_id", "updated_at") VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT ("library_id", "setting_key") DO UPDATE SET "value" = EXCLUDED."value", "updated_by_user_id" = EXCLUDED."updated_by_user_id", "updated_at" = NOW()`,
      [lib, SETTING, JSON.stringify(value), user.userId],
    );
    await this.auditService.log(org, { libraryId: lib, actorUserId: user.userId, action: 'SEATS_CHANGED', entityType: 'LIBRARY', entityId: lib, newValue: value });
    return this.current(db, lib);
  }

  @Post(':roomId')
  @RequireLibraryStaff('CHECK_IN', 'CHECKOUT')
  @HttpCode(HttpStatus.OK)
  async change(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('roomId', new ParseUUIDPipe()) roomId: string,
    @Body() { change }: SeatChangeDto,
  ): Promise<SeatsDto> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const { enabled, rooms } = await this.settings(db, lib);
    const room = rooms.find((r) => r.roomId === roomId);
    if (!enabled || !room) throw new NotFoundException('That room is not counted.');
    const today = (await loadLibraryCalendar(db, lib)).localDate(new Date());
    // One statement, so two people tapping at once both count.
    await db.query(
      `INSERT INTO "seat_counts" AS s ("library_id", "room_id", "day", "taken") VALUES ($1, $2, $3, GREATEST(0, $4::int))
       ON CONFLICT ("library_id", "room_id") DO UPDATE SET "day" = $3, "updated_at" = NOW(),
         "taken" = LEAST($5, GREATEST(0, CASE WHEN s."day" = $3 THEN s."taken" ELSE 0 END + $4))`,
      [lib, roomId, today, change, room.seats],
    );
    return this.current(db, lib);
  }

  private async settings(db: DataSource, libraryId: string): Promise<SeatSettings> {
    const [row] = await db.query(`SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = $2`, [libraryId, SETTING]);
    return row?.value ?? { enabled: false, rooms: [] };
  }

  private async current(db: DataSource, libraryId: string): Promise<SeatsDto> {
    const { enabled, rooms } = await this.settings(db, libraryId);
    const calendar = await loadLibraryCalendar(db, libraryId);
    const now = new Date();
    const open = stillOpen(calendar, now);
    const counts: { room_id: string; taken: number }[] = open
      ? await db.query(`SELECT "room_id", "taken" FROM "seat_counts" WHERE "library_id" = $1 AND "day" = $2`, [libraryId, calendar.localDate(now)])
      : [];
    const taken = new Map(counts.map((c) => [c.room_id, c.taken]));
    return { enabled, open, rooms: rooms.map((r) => ({ ...r, taken: Math.min(r.seats, taken.get(r.roomId) ?? 0) })) };
  }
}
