import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { ReadingController, WishlistController } from './reading.controller';
import { ReadingService } from './reading.service';
import { SavedSearchesController } from './saved-searches.controller';
import { SavedSearchesService } from './saved-searches.service';
import { WishlistService } from './wishlist.service';
import { YearReviewService } from './year-review.service';

/** What a reader wants to read, has read and aims to read. */
@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, NotificationsModule],
  controllers: [WishlistController, ReadingController, SavedSearchesController],
  providers: [WishlistService, ReadingService, SavedSearchesService, YearReviewService, OrgRoleGuard],
  exports: [WishlistService, ReadingService, SavedSearchesService, YearReviewService],
})
export class ReadingModule {}
