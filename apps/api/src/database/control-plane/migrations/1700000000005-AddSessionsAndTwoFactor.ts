import { MigrationInterface, QueryRunner } from 'typeorm';

/** Signed-in devices, so each can be signed out, and two-step sign-in with an authenticator app. */
export class AddSessionsAndTwoFactor1700000000005 implements MigrationInterface {
  name = 'AddSessionsAndTwoFactor1700000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_sessions" (
        "session_id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" UUID NOT NULL REFERENCES "users"("user_id") ON DELETE CASCADE,
        "device" VARCHAR(100) NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "expires_at" TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_user_sessions_user" ON "user_sessions"("user_id");
      CREATE INDEX IF NOT EXISTS "idx_user_sessions_expires" ON "user_sessions"("expires_at");
    `);
    // On from "enabled_at"; before that the secret waits for its first correct code.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_two_factor" (
        "user_id" UUID PRIMARY KEY REFERENCES "users"("user_id") ON DELETE CASCADE,
        "secret_encrypted" TEXT NOT NULL,
        "enabled_at" TIMESTAMPTZ NULL,
        "last_used_step" BIGINT NOT NULL DEFAULT 0,
        "recovery_hashes" TEXT[] NOT NULL DEFAULT '{}',
        "failed_codes" INT NOT NULL DEFAULT 0,
        "locked_until" TIMESTAMPTZ NULL
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "user_two_factor"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_sessions"`);
  }
}
