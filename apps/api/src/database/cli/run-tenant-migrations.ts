import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { UserEntity } from '../control-plane/entities/user.entity';
import { OrganizationEntity } from '../control-plane/entities/organization.entity';
import { OrgMembershipEntity } from '../control-plane/entities/org-membership.entity';
import { OrgInvitationEntity } from '../control-plane/entities/org-invitation.entity';
import { TenantDatabaseRegistryEntity } from '../control-plane/entities/tenant-registry.entity';
import { ControlPlaneAuditLogEntity } from '../control-plane/entities/control-plane-audit.entity';
import {
  TenantDatabaseRegistryService,
  TenantMigrationResult,
} from '../../modules/control-plane/tenant-database-registry.service';

dotenv.config({ path: path.resolve(__dirname, '../../../../../.env') });

async function run() {
  const targetOrgId = process.argv[2]; // Optional specific organization ID

  console.log('Connecting to Control-Plane to discover tenant fleet...');
  const controlPlaneDs = new DataSource({
    type: 'postgres',
    host: process.env.CONTROL_PLANE_DB_HOST || 'localhost',
    port: Number(process.env.CONTROL_PLANE_DB_PORT || 5432),
    username: process.env.CONTROL_PLANE_DB_USER || 'postgres',
    password: process.env.CONTROL_PLANE_DB_PASSWORD || 'postgres',
    database: process.env.CONTROL_PLANE_DB_NAME || 'control_plane_db',
    entities: [
      UserEntity,
      OrganizationEntity,
      OrgMembershipEntity,
      OrgInvitationEntity,
      TenantDatabaseRegistryEntity,
      ControlPlaneAuditLogEntity,
    ],
    synchronize: false,
    logging: false,
  });

  await controlPlaneDs.initialize();

  const registry = new TenantDatabaseRegistryService(
    controlPlaneDs.getRepository(TenantDatabaseRegistryEntity),
    controlPlaneDs,
    new ConfigService(process.env),
  );

  let results: TenantMigrationResult[];
  try {
    if (targetOrgId) {
      const databaseName = (await registry.getRegistryEntry(targetOrgId))?.database_name ?? targetOrgId;
      results = [
        await registry.runTenantMigrations(targetOrgId).then(
          (applied) => ({ organizationId: targetOrgId, databaseName, status: 'ok' as const, applied }),
          (err) => ({ organizationId: targetOrgId, databaseName, status: 'failed' as const, applied: 0, error: err?.message }),
        ),
      ];
    } else {
      results = await registry.runMigrationsForAllTenants();
    }
  } finally {
    await controlPlaneDs.destroy();
  }

  for (const { databaseName, organizationId, status, applied, error } of results) {
    if (status === 'ok') console.log(`  ${databaseName} (org ${organizationId}): ${applied} migration(s) applied`);
    else console.error(`  ${databaseName} (org ${organizationId}): FAILED: ${error}`);
  }
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`\nTenant migration complete. Success: ${results.length - failed}, Failed: ${failed}`);

  if (failed > 0) {
    console.error('Organizations that failed and are not up to date answer 503 until this succeeds. Fix the cause and run it again.');
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Fatal tenant migration runner error:', err);
  process.exit(1);
});
