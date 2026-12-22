import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { QuickFindController } from './quick-find.controller';
import { QuickFindService } from './quick-find.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity, UserEntity]), TenantConnectionModule],
  controllers: [QuickFindController],
  providers: [QuickFindService],
})
export class QuickFindModule {}
