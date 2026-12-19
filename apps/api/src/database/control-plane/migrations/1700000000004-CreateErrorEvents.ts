import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Error monitoring: one row per group of identical errors (same fingerprint)
 * within an organization, with a count and when it was first and last seen.
 */
export class CreateErrorEvents1700000000004 implements MigrationInterface {
  name = 'CreateErrorEvents1700000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "error_events" (
        "error_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "fingerprint" VARCHAR(64) NOT NULL,
        "source" VARCHAR(10) NOT NULL CHECK ("source" IN ('API', 'WEB')),
        "organization_id" UUID NULL REFERENCES "organizations"("organization_id") ON DELETE CASCADE,
        "library_id" UUID NULL,
        "name" VARCHAR(200) NOT NULL,
        "message" TEXT NOT NULL,
        "stack" TEXT NULL,
        "route" VARCHAR(400) NULL,
        "status_code" INTEGER NULL,
        "release" VARCHAR(100) NULL,
        "count" INTEGER NOT NULL DEFAULT 1,
        "first_seen" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "last_seen" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "resolved_at" TIMESTAMPTZ NULL,
        "resolved_by" UUID NULL
      );

      -- One group per fingerprint and organization (errors outside any organization share one bucket).
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_error_events_fingerprint_org"
        ON "error_events" ("fingerprint", (COALESCE("organization_id", '00000000-0000-0000-0000-000000000000'::uuid)));
      CREATE INDEX IF NOT EXISTS "idx_error_events_org_last_seen"
        ON "error_events" ("organization_id", "last_seen" DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "error_events"`);
  }
}
