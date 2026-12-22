import { MigrationInterface, QueryRunner } from 'typeorm';

/** Readers' saved searches with new-book alerts, and reports emailed to staff on a schedule. */
export class AddSavedSearchesAndReportSchedules1700000000008 implements MigrationInterface {
  name = 'AddSavedSearchesAndReportSchedules1700000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "saved_searches" (
        "search_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "keywords" VARCHAR(100) NULL,
        "author" VARCHAR(100) NULL,
        "genre" VARCHAR(100) NULL,
        "alerts_on" BOOLEAN NOT NULL DEFAULT TRUE,
        -- Books that arrived up to this moment have been dealt with.
        "checked_until" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (COALESCE("keywords", "author", "genre") IS NOT NULL)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_saved_searches" ON "saved_searches"(
        "library_id", "user_id", LOWER(COALESCE("keywords", '')), LOWER(COALESCE("author", '')), LOWER(COALESCE("genre", ''))
      );
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "report_schedules" (
        "schedule_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "kind" VARCHAR(30) NOT NULL,
        "frequency" VARCHAR(10) NOT NULL,
        "recipient_user_ids" UUID[] NOT NULL,
        "active" BOOLEAN NOT NULL DEFAULT TRUE,
        "next_run_on" DATE NOT NULL,
        "last_sent_at" TIMESTAMPTZ NULL,
        "last_error" TEXT NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_report_schedules_library" ON "report_schedules"("library_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "report_schedules"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "saved_searches"`);
  }
}
