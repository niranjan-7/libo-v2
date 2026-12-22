import { MigrationInterface, QueryRunner } from 'typeorm';

/** When each tenant database was last migrated, and why it failed if it did. */
export class TrackTenantMigrations1700000000007 implements MigrationInterface {
  name = 'TrackTenantMigrations1700000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tenant_database_registry"
        ADD COLUMN IF NOT EXISTS "migrated_at" TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS "last_error" TEXT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tenant_database_registry" DROP COLUMN IF EXISTS "last_error", DROP COLUMN IF EXISTS "migrated_at"
    `);
  }
}
