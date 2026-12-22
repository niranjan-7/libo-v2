import { MigrationInterface, QueryRunner } from 'typeorm';

/** Events, reading challenges, public reader profiles and family accounts. */
export class AddCommunityAndFamily1700000000011 implements MigrationInterface {
  name = 'AddCommunityAndFamily1700000000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // NULL: nobody said, so the book's categories decide (see book-audience.ts).
    await queryRunner.query(`
      ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "audience" VARCHAR(20) NULL CHECK ("audience" IN ('CHILDREN', 'TEEN', 'ADULT'))
    `);

    // Each session of a repeating event is a row of its own; series_id ties them together.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "events" (
        "event_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "series_id" UUID NULL,
        "kind" VARCHAR(20) NOT NULL CHECK ("kind" IN ('STORY_TIME', 'AUTHOR_TALK', 'WORKSHOP', 'BOOK_CLUB', 'OTHER')),
        "title" VARCHAR(150) NOT NULL,
        "description" TEXT NOT NULL DEFAULT '',
        "place" VARCHAR(150) NOT NULL,
        "starts_at" TIMESTAMPTZ NOT NULL,
        "ends_at" TIMESTAMPTZ NOT NULL,
        -- NULL has room for everyone
        "capacity" INT NULL CHECK ("capacity" BETWEEN 1 AND 10000),
        "audience" VARCHAR(20) NULL CHECK ("audience" IN ('CHILDREN', 'TEEN', 'ADULT')),
        "book_id" UUID NULL REFERENCES "books"("book_id") ON DELETE SET NULL,
        "cancelled_at" TIMESTAMPTZ NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ("ends_at" > "starts_at")
      );
      CREATE INDEX IF NOT EXISTS "idx_events_library" ON "events"("library_id", "starts_at");
      CREATE INDEX IF NOT EXISTS "idx_events_series" ON "events"("series_id");
      CREATE INDEX IF NOT EXISTS "idx_events_book" ON "events"("book_id");
      CREATE TABLE IF NOT EXISTS "event_signups" (
        "event_id" UUID NOT NULL REFERENCES "events"("event_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "status" VARCHAR(20) NOT NULL CHECK ("status" IN ('GOING', 'WAITLISTED')),
        "signed_up_at" TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        "attended_at" TIMESTAMPTZ NULL,
        "reminded_at" TIMESTAMPTZ NULL,
        PRIMARY KEY ("event_id", "user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_event_signups_user" ON "event_signups"("user_id");
    `);

    // The badge outlives the challenge, for those who earned it.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "challenges" (
        "challenge_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "title" VARCHAR(150) NOT NULL,
        "description" TEXT NOT NULL DEFAULT '',
        "target_books" INT NOT NULL CHECK ("target_books" BETWEEN 1 AND 1000),
        "starts_on" DATE NOT NULL,
        "ends_on" DATE NOT NULL,
        "category_id" UUID NULL REFERENCES "categories"("category_id") ON DELETE SET NULL,
        "audience" VARCHAR(20) NULL CHECK ("audience" IN ('CHILDREN', 'TEEN', 'ADULT')),
        "leaderboard" BOOLEAN NOT NULL DEFAULT FALSE,
        "badge_id" UUID NOT NULL REFERENCES "badges"("badge_id"),
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ("ends_on" >= "starts_on")
      );
      CREATE INDEX IF NOT EXISTS "idx_challenges_library" ON "challenges"("library_id", "ends_on");
      CREATE INDEX IF NOT EXISTS "idx_challenges_category" ON "challenges"("category_id");
      CREATE INDEX IF NOT EXISTS "idx_challenges_badge" ON "challenges"("badge_id");
      CREATE TABLE IF NOT EXISTS "challenge_entries" (
        "challenge_id" UUID NOT NULL REFERENCES "challenges"("challenge_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "show_name" BOOLEAN NOT NULL DEFAULT FALSE,
        "completed_at" TIMESTAMPTZ NULL,
        PRIMARY KEY ("challenge_id", "user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_challenge_entries_user" ON "challenge_entries"("user_id");
    `);

    // No row: private.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reader_public_profiles" (
        "user_id" UUID PRIMARY KEY,
        "visible" BOOLEAN NOT NULL DEFAULT FALSE,
        "show_shelf" BOOLEAN NOT NULL DEFAULT FALSE,
        "about" VARCHAR(300) NOT NULL DEFAULT '',
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS "reader_follows" (
        "follower_user_id" UUID NOT NULL,
        "followed_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("follower_user_id", "followed_user_id"),
        CHECK ("follower_user_id" <> "followed_user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_reader_follows_followed" ON "reader_follows"("followed_user_id");
    `);

    // The day a child turns 18 is kept instead of the date of birth: the parent's say ends then.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "family_links" (
        "child_user_id" UUID PRIMARY KEY,
        "guardian_user_id" UUID NOT NULL,
        "adult_on" DATE NOT NULL,
        "own_sign_in" BOOLEAN NOT NULL DEFAULT FALSE,
        "max_loans" INT NULL CHECK ("max_loans" BETWEEN 0 AND 100),
        "children_only" BOOLEAN NOT NULL DEFAULT FALSE,
        "consent_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "linked_by_user_id" UUID NOT NULL,
        CHECK ("child_user_id" <> "guardian_user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_family_links_guardian" ON "family_links"("guardian_user_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'family_links',
      'reader_follows',
      'reader_public_profiles',
      'challenge_entries',
      'challenges',
      'event_signups',
      'events',
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
    await queryRunner.query(`ALTER TABLE "books" DROP COLUMN IF EXISTS "audience"`);
  }
}
