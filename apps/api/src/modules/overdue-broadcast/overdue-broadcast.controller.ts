import { Body, ConflictException, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { NotificationChannel, OverdueBroadcastDto } from '@library/contracts';
import { DataSource, EntityManager } from 'typeorm';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const OVERDUE = `"loans" n JOIN "book_copies" c USING ("copy_id") JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
  WHERE n."library_id" = $1 AND n."status" IN ('ACTIVE', 'OVERDUE') AND n."due_at" < NOW()`;

export class SendOverdueDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Write a message.' })
  @MaxLength(1000)
  message!: string;
}

/** One message a day, at most, to everyone with an overdue book at this branch. */
@Controller('organizations/:orgId/libraries/:libraryId/overdue-broadcast')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff()
export class OverdueBroadcastController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async preview(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<OverdueBroadcastDto> {
    return this.current(await this.tenantConnectionService.getTenantConnection(org), lib);
  }

  @Post()
  async send(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() { message }: SendOverdueDto,
  ): Promise<OverdueBroadcastDto> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    await db.transaction(async (manager) => {
      const today = await this.today(manager, lib);
      const readers: { userId: string; titles: string[]; email: boolean }[] = await manager.query(
        `SELECT n."reader_user_id" AS "userId", array_agg(b."title" ORDER BY n."due_at") AS "titles",
                -- Who switched reminders off gets no email, only the message in the app
                COALESCE((SELECT np."due_date_reminders" FROM "notification_preferences" np WHERE np."user_id" = n."reader_user_id"), TRUE) AS "email"
         FROM ${OVERDUE} GROUP BY n."reader_user_id"`,
        [lib],
      );
      if (readers.length === 0) throw new ConflictException('Nobody has an overdue book right now.');
      const [sent] = await manager.query(
        `INSERT INTO "overdue_broadcasts" ("library_id", "sent_on", "message", "recipients", "sent_by_user_id") VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("library_id", "sent_on") DO NOTHING RETURNING "broadcast_id" AS "id"`,
        [lib, today, message, readers.length, user.userId],
      );
      if (!sent) throw new ConflictException('A message has already gone out today. The next one can be sent tomorrow.');
      for (const { userId, titles, email } of readers) {
        await this.notificationsService.createNotification(
          org,
          {
            userId,
            libraryId: lib,
            eventType: 'LOAN_OVERDUE_MESSAGE',
            title: 'About your overdue books',
            body: `${message}\n\nOverdue: ${titles.map((t) => `"${t}"`).join(', ')}.`,
            dedupeKey: `overdue-message:${sent.id}:${userId}`,
            payload: {},
            channels: email ? undefined : [NotificationChannel.IN_APP],
          },
          manager,
        );
      }
      await this.auditService.log(
        org,
        {
          libraryId: lib, actorUserId: user.userId, action: 'OVERDUE_MESSAGE_SENT', entityType: 'OVERDUE_BROADCAST', entityId: sent.id,
          newValue: { message, recipients: readers.length },
        },
        manager,
      );
    });
    return this.current(db, lib);
  }

  private async today(db: DataSource | EntityManager, libraryId: string) {
    return (await loadLibraryCalendar(db, libraryId)).localDate(new Date());
  }

  private async current(db: DataSource, libraryId: string): Promise<OverdueBroadcastDto> {
    const [counts] = await db.query(`SELECT COUNT(DISTINCT n."reader_user_id")::int AS "recipients", COUNT(*)::int AS "books" FROM ${OVERDUE}`, [libraryId]);
    const recent = await db.query(
      `SELECT s."created_at" AS "sentAt", COALESCE(p."display_name", 'Staff') AS "sentByName", s."recipients", s."message", s."sent_on"::text AS "day"
       FROM "overdue_broadcasts" s LEFT JOIN "reader_profiles" p ON p."user_id" = s."sent_by_user_id"
       WHERE s."library_id" = $1 ORDER BY s."sent_on" DESC LIMIT 5`,
      [libraryId],
    );
    const today = await this.today(db, libraryId);
    return {
      ...counts,
      sentToday: recent[0]?.day === today,
      recent: recent.map(({ day: _day, ...r }: { day: string } & OverdueBroadcastDto['recent'][number]) => r),
    };
  }
}
