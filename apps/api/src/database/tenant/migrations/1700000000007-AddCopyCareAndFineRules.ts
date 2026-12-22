import { MigrationInterface, QueryRunner } from 'typeorm';

/** Replacements, copy history, stocktakes, fine events and waiver requests. */
export class AddCopyCareAndFineRules1700000000007 implements MigrationInterface {
  name = 'AddCopyCareAndFineRules1700000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "copy_replacements" (
        "replacement_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "copy_id" UUID NOT NULL REFERENCES "book_copies"("copy_id") ON DELETE CASCADE,
        "reason" VARCHAR(20) NOT NULL,
        "source" VARCHAR(20) NOT NULL,
        "notes" TEXT NULL,
        "estimated_cost" NUMERIC(10, 2) NOT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'REQUESTED',
        "requested_by_user_id" UUID NOT NULL,
        "new_copy_id" UUID NULL REFERENCES "book_copies"("copy_id") ON DELETE SET NULL,
        "cancel_reason" TEXT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_copy_replacements_one_open" ON "copy_replacements"("copy_id")
        WHERE "status" IN ('REQUESTED', 'APPROVED', 'ORDERED');
      CREATE INDEX IF NOT EXISTS "idx_copy_replacements_library" ON "copy_replacements"("library_id", "created_at");
      CREATE INDEX IF NOT EXISTS "idx_copy_replacements_new_copy" ON "copy_replacements"("new_copy_id");
    `);

    // Condition changes, repairs and replacement steps of each copy.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "copy_history" (
        "entry_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "copy_id" UUID NOT NULL REFERENCES "book_copies"("copy_id") ON DELETE CASCADE,
        "loan_id" UUID NULL REFERENCES "loans"("loan_id") ON DELETE SET NULL,
        "kind" VARCHAR(30) NOT NULL,
        "old_condition" VARCHAR(50) NULL,
        "new_condition" VARCHAR(50) NULL,
        "note" TEXT NULL,
        "actor_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX IF NOT EXISTS "idx_copy_history_copy" ON "copy_history"("copy_id", "created_at");
      CREATE INDEX IF NOT EXISTS "idx_copy_history_library" ON "copy_history"("library_id", "kind");
      CREATE INDEX IF NOT EXISTS "idx_copy_history_loan" ON "copy_history"("loan_id");
    `);

    // shelf_id is NULL when the whole branch is counted. "result" is the saved report.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "stocktakes" (
        "stocktake_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "shelf_id" UUID NULL REFERENCES "locations"("location_id") ON DELETE CASCADE,
        "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
        "started_by_user_id" UUID NOT NULL,
        "started_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "finished_at" TIMESTAMPTZ NULL,
        "result" JSONB NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_stocktakes_one_open"
        ON "stocktakes"("library_id", COALESCE("shelf_id", '00000000-0000-0000-0000-000000000000'::uuid))
        WHERE "status" = 'OPEN';
      CREATE INDEX IF NOT EXISTS "idx_stocktakes_shelf" ON "stocktakes"("shelf_id");
      CREATE TABLE IF NOT EXISTS "stocktake_scans" (
        "stocktake_id" UUID NOT NULL REFERENCES "stocktakes"("stocktake_id") ON DELETE CASCADE,
        "barcode" VARCHAR(100) NOT NULL,
        "copy_id" UUID NULL REFERENCES "book_copies"("copy_id") ON DELETE SET NULL,
        "shelf_id" UUID NOT NULL REFERENCES "locations"("location_id") ON DELETE CASCADE,
        "scanned_by_user_id" UUID NOT NULL,
        "scanned_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("stocktake_id", "barcode")
      );
      CREATE INDEX IF NOT EXISTS "idx_stocktake_scans_copy" ON "stocktake_scans"("copy_id");
      CREATE INDEX IF NOT EXISTS "idx_stocktake_scans_shelf" ON "stocktake_scans"("shelf_id");
    `);

    // AMNESTY: no new fines in the date range. READ_AWAY: each book returned takes something off.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "fine_events" (
        "event_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "kind" VARCHAR(20) NOT NULL,
        "name" VARCHAR(100) NOT NULL,
        "starts_on" DATE NOT NULL,
        "ends_on" DATE NOT NULL,
        "waive_up_to" NUMERIC(10, 2) NULL,
        "waived_at" TIMESTAMPTZ NULL,
        "amount_per_book" NUMERIC(10, 2) NULL,
        "max_per_reader" NUMERIC(10, 2) NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "cancelled_on" DATE NULL,
        CHECK ("ends_on" >= "starts_on")
      );
      CREATE INDEX IF NOT EXISTS "idx_fine_events_library" ON "fine_events"("library_id", "starts_on");
      CREATE TABLE IF NOT EXISTS "fine_event_credits" (
        "event_id" UUID NOT NULL REFERENCES "fine_events"("event_id") ON DELETE CASCADE,
        "reader_user_id" UUID NOT NULL,
        "book_id" UUID NOT NULL REFERENCES "books"("book_id") ON DELETE CASCADE,
        "loan_id" UUID NULL REFERENCES "loans"("loan_id") ON DELETE SET NULL,
        "amount" NUMERIC(10, 2) NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("event_id", "reader_user_id", "book_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_fine_event_credits_loan" ON "fine_event_credits"("loan_id");
      CREATE INDEX IF NOT EXISTS "idx_fine_event_credits_book" ON "fine_event_credits"("book_id");
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "fine_waiver_requests" (
        "request_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "reader_user_id" UUID NOT NULL,
        "fine_ids" UUID[] NOT NULL,
        "message" TEXT NOT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        "amount_waived" NUMERIC(10, 2) NULL,
        "decision_note" TEXT NULL,
        "decided_by_user_id" UUID NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "decided_at" TIMESTAMPTZ NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_fine_waiver_requests_library" ON "fine_waiver_requests"("library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_fine_waiver_requests_reader" ON "fine_waiver_requests"("reader_user_id");
    `);

    // When a loan would be due if no day were closed, so removing a holiday can move it back.
    await queryRunner.query(`ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "intended_due_at" TIMESTAMPTZ NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "loans" DROP COLUMN IF EXISTS "intended_due_at"`);
    for (const table of [
      'fine_waiver_requests',
      'fine_event_credits',
      'fine_events',
      'stocktake_scans',
      'stocktakes',
      'copy_history',
      'copy_replacements',
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
