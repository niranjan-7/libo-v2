import { MigrationInterface, QueryRunner } from 'typeorm';

/** Readers' purchase suggestions, copies moving between branches, and self-checkout kiosks. */
export class AddSuggestionsTransfersAndKiosks1700000000009 implements MigrationInterface {
  name = 'AddSuggestionsTransfersAndKiosks1700000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "purchase_suggestions" (
        "suggestion_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "title" VARCHAR(500) NOT NULL,
        "author" VARCHAR(255) NULL,
        -- Digits and X only
        "isbn" VARCHAR(13) NULL,
        "reason" TEXT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
        "suggested_by_user_id" UUID NOT NULL,
        "decision_note" TEXT NULL,
        "decided_by_user_id" UUID NULL,
        "decided_at" TIMESTAMPTZ NULL,
        "book_id" UUID NULL REFERENCES "books"("book_id") ON DELETE SET NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_purchase_suggestions_library" ON "purchase_suggestions"("library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_purchase_suggestions_book" ON "purchase_suggestions"("book_id");
      CREATE TABLE IF NOT EXISTS "purchase_suggestion_votes" (
        "suggestion_id" UUID NOT NULL REFERENCES "purchase_suggestions"("suggestion_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("suggestion_id", "user_id")
      );
    `);

    // The copy stays the sending library's until it is received.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "copy_transfers" (
        "transfer_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "from_library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "to_library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "edition_id" UUID NOT NULL REFERENCES "book_editions"("edition_id") ON DELETE CASCADE,
        "copy_id" UUID NULL REFERENCES "book_copies"("copy_id") ON DELETE CASCADE,
        -- As it was when sent: the copy may get a new barcode on arrival
        "barcode" VARCHAR(100) NULL,
        "reservation_id" UUID NULL REFERENCES "reservations"("reservation_id") ON DELETE SET NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'REQUESTED',
        "note" TEXT NULL,
        "cancel_reason" TEXT NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ("from_library_id" <> "to_library_id"),
        CHECK ("status" <> 'IN_TRANSIT' OR "copy_id" IS NOT NULL)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_copy_transfers_in_transit" ON "copy_transfers"("copy_id") WHERE "status" = 'IN_TRANSIT';
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_copy_transfers_hold" ON "copy_transfers"("reservation_id")
        WHERE "status" IN ('REQUESTED', 'IN_TRANSIT');
      CREATE INDEX IF NOT EXISTS "idx_copy_transfers_from" ON "copy_transfers"("from_library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_copy_transfers_to" ON "copy_transfers"("to_library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_copy_transfers_edition" ON "copy_transfers"("edition_id");
      CREATE INDEX IF NOT EXISTS "idx_copy_transfers_copy" ON "copy_transfers"("copy_id");
      CREATE INDEX IF NOT EXISTS "idx_copy_transfers_reservation" ON "copy_transfers"("reservation_id");
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "kiosk_sessions" (
        "kiosk_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "started_by_user_id" UUID NOT NULL,
        "pin_hash" VARCHAR(100) NOT NULL,
        "failed_pins" INT NOT NULL DEFAULT 0,
        "locked_until" TIMESTAMPTZ NULL,
        "started_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "last_used_at" TIMESTAMPTZ NULL,
        "ended_at" TIMESTAMPTZ NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_kiosk_sessions_library" ON "kiosk_sessions"("library_id") WHERE "ended_at" IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['kiosk_sessions', 'copy_transfers', 'purchase_suggestion_votes', 'purchase_suggestions']) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
