import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrganizationEntity } from '../../database/control-plane/entities/organization.entity';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { OrgInvitationEntity } from '../../database/control-plane/entities/org-invitation.entity';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { ControlPlaneAuditLogEntity } from '../../database/control-plane/entities/control-plane-audit.entity';
import { LibraryDirectoryEntity } from '../../database/control-plane/entities/library-directory.entity';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';
import { InvitationsController } from './invitations.controller';
import { OwnershipController } from './ownership.controller';
import { OwnershipService } from './ownership.service';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrganizationEntity,
      OrgMembershipEntity,
      OrgInvitationEntity,
      UserEntity,
      ControlPlaneAuditLogEntity,
      LibraryDirectoryEntity,
    ]),
    ControlPlaneModule,
    TenantConnectionModule,
    AuthModule,
    NotificationsModule,
  ],
  providers: [OrganizationsService, OwnershipService, OrgRoleGuard],
  controllers: [OrganizationsController, InvitationsController, OwnershipController],
  exports: [OrganizationsService, OrgRoleGuard],
})
export class OrganizationsModule {}
