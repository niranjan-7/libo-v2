import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { DataSource } from 'typeorm';
import { EmailModule } from '../email/email.module';
import { EmailService } from '../email/email.service';
import { EmailNotificationSender } from './email-notification-sender';
import { LogNotificationSender, NOTIFICATION_SENDER } from './notification-sender';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
    EmailModule,
  ],
  providers: [
    NotificationsService,
    {
      provide: NOTIFICATION_SENDER,
      inject: [EmailService, DataSource],
      useFactory: (email: EmailService, controlPlane: DataSource) =>
        email.configured ? new EmailNotificationSender(email, controlPlane) : new LogNotificationSender(),
    },
  ],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
