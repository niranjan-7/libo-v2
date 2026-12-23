import { ControlPlaneAuditLogEntity } from './entities/control-plane-audit.entity';
import { LibraryDirectoryEntity } from './entities/library-directory.entity';
import { OrgInvitationEntity } from './entities/org-invitation.entity';
import { OrgMembershipEntity } from './entities/org-membership.entity';
import { OrganizationEntity } from './entities/organization.entity';
import { TenantDatabaseRegistryEntity } from './entities/tenant-registry.entity';
import { UserEntity } from './entities/user.entity';
import { InitialControlPlane1700000000000 } from './migrations/1700000000000-InitialControlPlane';
import { AddUserDisplayName1700000000002 } from './migrations/1700000000002-AddUserDisplayName';
import { CreateLibrariesDirectory1700000000003 } from './migrations/1700000000003-CreateLibrariesDirectory';
import { CreateErrorEvents1700000000004 } from './migrations/1700000000004-CreateErrorEvents';
import { AddSessionsAndTwoFactor1700000000005 } from './migrations/1700000000005-AddSessionsAndTwoFactor';
import { AddPasswordResets1700000000006 } from './migrations/1700000000006-AddPasswordResets';
import { TrackTenantMigrations1700000000007 } from './migrations/1700000000007-TrackTenantMigrations';
import { AddUserPreferences1700000000008 } from './migrations/1700000000008-AddUserPreferences';
import { AddOwnershipOffers1700000000009 } from './migrations/1700000000009-AddOwnershipOffers';
import { AddErrorSummaries1700000000010 } from './migrations/1700000000010-AddErrorSummaries';

export const CONTROL_PLANE_ENTITIES = [
  UserEntity,
  OrganizationEntity,
  OrgMembershipEntity,
  OrgInvitationEntity,
  TenantDatabaseRegistryEntity,
  ControlPlaneAuditLogEntity,
  LibraryDirectoryEntity,
];

/** In the order they are applied. New ones go at the end. */
export const CONTROL_PLANE_MIGRATIONS = [
  InitialControlPlane1700000000000,
  AddUserDisplayName1700000000002,
  CreateLibrariesDirectory1700000000003,
  CreateErrorEvents1700000000004,
  AddSessionsAndTwoFactor1700000000005,
  AddPasswordResets1700000000006,
  TrackTenantMigrations1700000000007,
  AddUserPreferences1700000000008,
  AddOwnershipOffers1700000000009,
  AddErrorSummaries1700000000010,
];
