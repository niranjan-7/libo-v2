import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { LogNotificationSender, NOTIFICATION_SENDER } from './notification-sender';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
  ],
  // Swap LogNotificationSender for a real provider's sender to send email (see notification-sender.ts).
  providers: [NotificationsService, { provide: NOTIFICATION_SENDER, useClass: LogNotificationSender }],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
