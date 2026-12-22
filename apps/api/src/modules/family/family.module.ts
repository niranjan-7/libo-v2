import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AccountModule } from '../account/account.module';
import { AuditModule } from '../audit/audit.module';
import { CirculationModule } from '../circulation/circulation.module';
import { FinesModule } from '../fines/fines.module';
import { LibraryCardModule } from '../library-card/library-card.module';
import { MembersModule } from '../members/members.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { WalletModule } from '../wallet/wallet.module';
import { FamilyController, MemberFamilyController } from './family.controller';
import { FamilyService } from './family.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity]),
    TenantConnectionModule,
    AccountModule,
    AuditModule,
    CirculationModule,
    FinesModule,
    LibraryCardModule,
    MembersModule,
    NotificationsModule,
    WalletModule,
  ],
  controllers: [FamilyController, MemberFamilyController],
  providers: [FamilyService],
})
export class FamilyModule {}
