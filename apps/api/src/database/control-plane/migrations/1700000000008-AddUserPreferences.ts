import { MigrationInterface, QueryRunner } from 'typeorm';

/** How each person likes the app: theme, desk shortcuts, tips and the tour. The same on every device and in every library. */
export class AddUserPreferences1700000000008 implements MigrationInterface {
  name = 'AddUserPreferences1700000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_preferences" (
        "user_id" UUID PRIMARY KEY REFERENCES "users"("user_id") ON DELETE CASCADE,
        "value" JSONB NOT NULL,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "user_preferences"`);
  }
}
