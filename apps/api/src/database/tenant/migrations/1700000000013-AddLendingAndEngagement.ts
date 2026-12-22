import { MigrationInterface, QueryRunner } from 'typeorm';

/** Reference-only copies, periodicals, notes, donations, shifts, seat counts, overdue messages and blind dates. */
export class AddLendingAndEngagement1700000000013 implements MigrationInterface {
  name = 'AddLendingAndEngagement1700000000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "book_copies" ADD COLUMN IF NOT EXISTS "reference_only" BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE "book_editions" ADD COLUMN IF NOT EXISTS "page_count" INT NULL CHECK ("page_count" > 0);
      CREATE TABLE IF NOT EXISTS "reference_dismissals" (
        "copy_id" UUID PRIMARY KEY REFERENCES "book_copies"("copy_id") ON DELETE CASCADE,
        "until" TIMESTAMPTZ NOT NULL,
        "dismissed_by_user_id" UUID NOT NULL
      );
    `);

    // A periodical is a book in the catalog and each issue an edition of it, so lending, holds, labels and
    // search work for them as they are.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "periodicals" (
        "periodical_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "book_id" UUID NOT NULL REFERENCES "books"("book_id"),
        "kind" VARCHAR(20) NOT NULL CHECK ("kind" IN ('MAGAZINE', 'NEWSPAPER')),
        "frequency" VARCHAR(20) NOT NULL CHECK ("frequency" IN ('DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY')),
        "next_due_on" DATE NOT NULL,
        "library_only" BOOLEAN NOT NULL DEFAULT TRUE,
        "archive_after_months" INT NULL CHECK ("archive_after_months" BETWEEN 1 AND 120),
        "shelf_location_id" UUID NOT NULL REFERENCES "locations"("location_id"),
        "ended_at" TIMESTAMPTZ NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE ("library_id", "book_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_periodicals_book" ON "periodicals"("book_id");
      CREATE INDEX IF NOT EXISTS "idx_periodicals_shelf" ON "periodicals"("shelf_location_id");
      CREATE TABLE IF NOT EXISTS "periodical_issues" (
        "issue_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "periodical_id" UUID NOT NULL REFERENCES "periodicals"("periodical_id") ON DELETE CASCADE,
        "due_on" DATE NOT NULL,
        "label" VARCHAR(100) NOT NULL,
        "status" VARCHAR(20) NOT NULL CHECK ("status" IN ('RECEIVED', 'MISSING')),
        "received_at" TIMESTAMPTZ NULL,
        "edition_id" UUID NULL REFERENCES "book_editions"("edition_id") ON DELETE SET NULL,
        "archived_at" TIMESTAMPTZ NULL,
        UNIQUE ("periodical_id", "due_on")
      );
      CREATE INDEX IF NOT EXISTS "idx_periodical_issues_edition" ON "periodical_issues"("edition_id");
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "book_notes" (
        "note_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" UUID NOT NULL,
        "book_id" UUID NOT NULL REFERENCES "books"("book_id") ON DELETE CASCADE,
        "kind" VARCHAR(10) NOT NULL CHECK ("kind" IN ('QUOTE', 'NOTE')),
        "body" TEXT NOT NULL,
        "page" VARCHAR(20) NOT NULL DEFAULT '',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_book_notes_user" ON "book_notes"("user_id", "book_id");
      CREATE INDEX IF NOT EXISTS "idx_book_notes_book" ON "book_notes"("book_id");

      CREATE TABLE IF NOT EXISTS "book_donations" (
        "donation_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "donor_user_id" UUID NOT NULL,
        "isbn" VARCHAR(20) NULL,
        "title" VARCHAR(500) NOT NULL,
        "author" VARCHAR(255) NULL,
        "condition" VARCHAR(50) NOT NULL,
        "message" VARCHAR(500) NOT NULL DEFAULT '',
        "show_name" BOOLEAN NOT NULL DEFAULT FALSE,
        "status" VARCHAR(20) NOT NULL DEFAULT 'OFFERED' CHECK ("status" IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'RECEIVED')),
        "staff_note" VARCHAR(500) NOT NULL DEFAULT '',
        "decided_by_user_id" UUID NULL,
        "book_id" UUID NULL REFERENCES "books"("book_id") ON DELETE SET NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_book_donations_library" ON "book_donations"("library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_book_donations_donor" ON "book_donations"("donor_user_id");
      CREATE INDEX IF NOT EXISTS "idx_book_donations_book" ON "book_donations"("book_id");
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "volunteer_shifts" (
        "shift_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "title" VARCHAR(150) NOT NULL,
        "notes" VARCHAR(1000) NOT NULL DEFAULT '',
        "starts_at" TIMESTAMPTZ NOT NULL,
        "ends_at" TIMESTAMPTZ NOT NULL,
        "places" INT NOT NULL CHECK ("places" BETWEEN 1 AND 100),
        "cancelled_at" TIMESTAMPTZ NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ("ends_at" > "starts_at")
      );
      CREATE INDEX IF NOT EXISTS "idx_volunteer_shifts_library" ON "volunteer_shifts"("library_id", "starts_at");
      CREATE TABLE IF NOT EXISTS "shift_signups" (
        "shift_id" UUID NOT NULL REFERENCES "volunteer_shifts"("shift_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'ASKED' CHECK ("status" IN ('ASKED', 'APPROVED', 'DECLINED')),
        -- NULL until staff say whether the volunteer came
        "attended" BOOLEAN NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("shift_id", "user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_shift_signups_user" ON "shift_signups"("user_id");

      -- Which rooms there are is a library setting; a count only means something on its day.
      CREATE TABLE IF NOT EXISTS "seat_counts" (
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "room_id" UUID NOT NULL,
        "day" DATE NOT NULL,
        "taken" INT NOT NULL CHECK ("taken" >= 0),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("library_id", "room_id")
      );

      CREATE TABLE IF NOT EXISTS "overdue_broadcasts" (
        "broadcast_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "sent_on" DATE NOT NULL,
        "message" VARCHAR(1000) NOT NULL,
        "recipients" INT NOT NULL,
        "sent_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        -- Once a day, whoever sends it
        UNIQUE ("library_id", "sent_on")
      );

      CREATE TABLE IF NOT EXISTS "blind_dates" (
        "blind_date_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        -- What readers ask for at the desk
        "number" INT NOT NULL,
        "copy_id" UUID NOT NULL REFERENCES "book_copies"("copy_id") ON DELETE CASCADE,
        "teaser" VARCHAR(500) NOT NULL,
        "genre" VARCHAR(100) NOT NULL,
        "taken_at" TIMESTAMPTZ NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE ("library_id", "number")
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_blind_dates_copy" ON "blind_dates"("copy_id") WHERE "taken_at" IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'blind_dates', 'overdue_broadcasts', 'seat_counts', 'shift_signups', 'volunteer_shifts', 'book_donations', 'book_notes',
      'periodical_issues', 'periodicals', 'reference_dismissals',
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
    await queryRunner.query(`ALTER TABLE "book_editions" DROP COLUMN IF EXISTS "page_count"`);
    await queryRunner.query(`ALTER TABLE "book_copies" DROP COLUMN IF EXISTS "reference_only"`);
  }
}
