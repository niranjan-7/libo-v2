import { MigrationInterface, QueryRunner } from 'typeorm';

/** Links for choosing a new password. A row goes as soon as its link is used, so what's here still works or has expired. */
export class AddPasswordResets1700000000006 implements MigrationInterface {
  name = 'AddPasswordResets1700000000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "password_resets" (
        "token_hash" CHAR(64) PRIMARY KEY,
        "user_id" UUID NOT NULL REFERENCES "users"("user_id") ON DELETE CASCADE,
        "expires_at" TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_password_resets_user" ON "password_resets"("user_id");
      CREATE INDEX IF NOT EXISTS "idx_password_resets_expires" ON "password_resets"("expires_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "password_resets"`);
  }
}
