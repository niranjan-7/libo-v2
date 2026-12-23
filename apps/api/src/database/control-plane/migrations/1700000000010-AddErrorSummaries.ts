import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * For the daily email about new errors: which ones were in it already, and the last day an
 * organization got one. Errors from before this aren't new.
 */
export class AddErrorSummaries1700000000010 implements MigrationInterface {
  name = 'AddErrorSummaries1700000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "error_events" ADD COLUMN IF NOT EXISTS "summarized_at" TIMESTAMPTZ NULL;
      UPDATE "error_events" SET "summarized_at" = NOW() WHERE "summarized_at" IS NULL;
      CREATE INDEX IF NOT EXISTS "idx_error_events_to_summarize" ON "error_events"("organization_id")
        WHERE "summarized_at" IS NULL AND "resolved_at" IS NULL;
      ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "error_summary_on" DATE NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "organizations" DROP COLUMN IF EXISTS "error_summary_on";
      ALTER TABLE "error_events" DROP COLUMN IF EXISTS "summarized_at";
    `);
  }
}
