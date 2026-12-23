import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { validateEnvironment } from './config/env.validation';
import { getControlPlaneTypeOrmConfig } from './config/database.config';
import { HealthModule } from './modules/health/health.module';
import { ControlPlaneModule } from './modules/control-plane/control-plane.module';
import { TenantConnectionModule } from './modules/tenant-connection/tenant-connection.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CirculationModule } from './modules/circulation/circulation.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { FinesModule } from './modules/fines/fines.module';
import { BackgroundJobsModule } from './modules/jobs/background-jobs.module';
import { CommunityModule } from './modules/community/community.module';
import { FloorPlanModule } from './modules/floor-plan/floor-plan.module';
import { LibrariesModule } from './modules/libraries/libraries.module';
import { LibraryCardModule } from './modules/library-card/library-card.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ErrorEventsModule } from './modules/error-events/error-events.module';
import { OpeningHoursModule } from './modules/opening-hours/opening-hours.module';
import { ReadingModule } from './modules/reading/reading.module';
import { CopyCareModule } from './modules/copy-care/copy-care.module';
import { QuickFindModule } from './modules/quick-find/quick-find.module';
import { NoticesModule } from './modules/notices/notices.module';
import { EventsModule } from './modules/events/events.module';
import { ChallengesModule } from './modules/challenges/challenges.module';
import { ProfilesModule } from './modules/profiles/profiles.module';
import { FamilyModule } from './modules/family/family.module';
import { PeriodicalsModule } from './modules/periodicals/periodicals.module';
import { BookNotesModule } from './modules/book-notes/book-notes.module';
import { DonationsModule } from './modules/donations/donations.module';
import { ShiftsModule } from './modules/shifts/shifts.module';
import { SeatsModule } from './modules/seats/seats.module';
import { OverdueBroadcastModule } from './modules/overdue-broadcast/overdue-broadcast.module';
import { DeskOptionsModule } from './modules/desk-options/desk-options.module';
import { BlindDatesModule } from './modules/blind-dates/blind-dates.module';
import { MembersModule } from './modules/members/members.module';
import { PlansModule } from './modules/plans/plans.module';
import { BrandingModule } from './modules/branding/branding.module';
import { LostFoundModule } from './modules/lost-found/lost-found.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { RolesModule } from './modules/roles/roles.module';
import { DeskModule } from './modules/desk/desk.module';
import { SuggestionsModule } from './modules/suggestions/suggestions.module';
import { TransfersModule } from './modules/transfers/transfers.module';
import { KioskModule } from './modules/kiosk/kiosk.module';
import { AccountModule } from './modules/account/account.module';
import { AppController } from './app.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
      envFilePath: ['.env', '../../.env'],
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => getControlPlaneTypeOrmConfig(configService),
    }),
    // Defaults only; the routes guarded by AuthRateLimitGuard set their own limits.
    // Cron jobs live in JobsSchedulerService (SCHEDULED_JOBS_ENABLED switches them off).
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    ControlPlaneModule,
    TenantConnectionModule,
    AuthModule,
    OrganizationsModule,
    LibrariesModule,
    CatalogModule,
    CirculationModule,
    AuditModule,
    NotificationsModule,
    WalletModule,
    FinesModule,
    BackgroundJobsModule,
    CommunityModule,
    FloorPlanModule,
    LibraryCardModule,
    ReportsModule,
    ErrorEventsModule,
    OpeningHoursModule,
    ReadingModule,
    QuickFindModule,
    DeskModule,
    RolesModule,
    LostFoundModule,
    FeedbackModule,
    BrandingModule,
    PlansModule,
    MembersModule,
    NoticesModule,
    EventsModule,
    ChallengesModule,
    ProfilesModule,
    FamilyModule,
    PeriodicalsModule,
    BookNotesModule,
    DonationsModule,
    ShiftsModule,
    SeatsModule,
    OverdueBroadcastModule,
    BlindDatesModule,
    DeskOptionsModule,
    CopyCareModule,
    SuggestionsModule,
    TransfersModule,
    KioskModule,
    AccountModule,
    HealthModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
