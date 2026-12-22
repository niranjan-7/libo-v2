import { MigrationInterface, QueryRunner } from 'typeorm';

/** Staff notes, condition photos, notices, membership plans, custom roles, lost-and-found and feedback. */
export class AddDeskAndAdminEssentials1700000000010 implements MigrationInterface {
  name = 'AddDeskAndAdminEssentials1700000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reader_notes" (
        "note_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "reader_user_id" UUID NOT NULL,
        "body" TEXT NOT NULL,
        "author_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_reader_notes_reader" ON "reader_notes"("library_id", "reader_user_id", "created_at");
    `);

    // Shrunk in the browser before upload; one per history entry.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "copy_photos" (
        "entry_id" UUID PRIMARY KEY REFERENCES "copy_history"("entry_id") ON DELETE CASCADE,
        "mime_type" VARCHAR(20) NOT NULL CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp')),
        "image" BYTEA NOT NULL CHECK (octet_length("image") <= 600000)
      );
    `);

    // library_id is NULL for the whole organization.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notices" (
        "notice_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "kind" VARCHAR(20) NOT NULL CHECK ("kind" IN ('CLOSURE', 'HOLIDAY', 'NEW_ARRIVALS', 'GENERAL')),
        "title" VARCHAR(150) NOT NULL,
        "body" TEXT NOT NULL DEFAULT '',
        "starts_on" DATE NOT NULL,
        "ends_on" DATE NOT NULL,
        "notify" BOOLEAN NOT NULL DEFAULT FALSE,
        "notified_at" TIMESTAMPTZ NULL,
        "created_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ("ends_on" >= "starts_on")
      );
      CREATE INDEX IF NOT EXISTS "idx_notices_library" ON "notices"("library_id", "ends_on");
    `);

    // A membership without a plan follows the library's circulation policy.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "membership_plans" (
        "plan_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "name" VARCHAR(60) NOT NULL,
        "max_loans" INT NOT NULL CHECK ("max_loans" BETWEEN 0 AND 100),
        "max_holds" INT NOT NULL CHECK ("max_holds" BETWEEN 0 AND 100),
        "loan_days" INT NOT NULL CHECK ("loan_days" BETWEEN 1 AND 365),
        "fee" NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK ("fee" >= 0),
        -- NULL never runs out
        "valid_months" INT NULL CHECK ("valid_months" BETWEEN 1 AND 60),
        "active" BOOLEAN NOT NULL DEFAULT TRUE,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_membership_plans_name" ON "membership_plans"("library_id", LOWER("name")) WHERE "active";
    `);

    // What someone may do at the desk on top of being a reader. The API owns the list of permissions.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "custom_roles" (
        "role_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "name" VARCHAR(60) NOT NULL,
        "permissions" TEXT[] NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_custom_roles_name" ON "custom_roles"("library_id", LOWER("name"));
      ALTER TABLE "library_memberships"
        ADD COLUMN IF NOT EXISTS "plan_id" UUID NULL REFERENCES "membership_plans"("plan_id") ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS "plan_expires_at" TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS "custom_role_id" UUID NULL REFERENCES "custom_roles"("role_id") ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS "idx_library_memberships_plan" ON "library_memberships"("plan_id");
      CREATE INDEX IF NOT EXISTS "idx_library_memberships_custom_role" ON "library_memberships"("custom_role_id");
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "found_items" (
        "item_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "description" VARCHAR(300) NOT NULL,
        "found_where" VARCHAR(150) NULL,
        "found_on" DATE NOT NULL,
        -- Seen by staff only, to check a claim against
        "private_note" TEXT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'FOUND' CHECK ("status" IN ('FOUND', 'RETURNED', 'DISPOSED')),
        "logged_by_user_id" UUID NOT NULL,
        "closed_at" TIMESTAMPTZ NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_found_items_library" ON "found_items"("library_id", "status");
      CREATE TABLE IF NOT EXISTS "found_item_claims" (
        "item_id" UUID NOT NULL REFERENCES "found_items"("item_id") ON DELETE CASCADE,
        "claimant_user_id" UUID NOT NULL,
        "message" TEXT NOT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'ACCEPTED', 'DECLINED')),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("item_id", "claimant_user_id")
      );
    `);

    // An anonymous message has no user id at all, so nobody can look it up later, and nobody can be answered.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "feedback_messages" (
        "feedback_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "sender_user_id" UUID NULL,
        "body" TEXT NOT NULL,
        "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'DONE')),
        "reply" TEXT NULL,
        "replied_by_user_id" UUID NULL,
        "replied_at" TIMESTAMPTZ NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS "idx_feedback_messages_library" ON "feedback_messages"("library_id", "status");
      CREATE INDEX IF NOT EXISTS "idx_feedback_messages_sender" ON "feedback_messages"("sender_user_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "library_memberships"
        DROP COLUMN IF EXISTS "plan_id", DROP COLUMN IF EXISTS "plan_expires_at", DROP COLUMN IF EXISTS "custom_role_id"
    `);
    for (const table of [
      'feedback_messages',
      'found_item_claims',
      'found_items',
      'custom_roles',
      'membership_plans',
      'notices',
      'copy_photos',
      'reader_notes',
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
