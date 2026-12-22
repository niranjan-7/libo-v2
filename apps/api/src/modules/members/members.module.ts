import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { AuditModule } from '../audit/audit.module';
import { EmailModule } from '../email/email.module';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { FirstSignInController, MembersController } from './members.controller';
import { MembersService } from './members.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule, AuditModule, EmailModule],
  controllers: [MembersController, FirstSignInController],
  providers: [MembersService],
  exports: [MembersService],
})
export class MembersModule {}
