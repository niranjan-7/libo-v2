import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-user notification choices for the organization. A user with no row gets
 * the defaults (everything on), so existing users need no backfill.
 */
export class AddNotificationPreferences1700000000005 implements MigrationInterface {
  name = 'AddNotificationPreferences1700000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notification_preferences" (
        "user_id" UUID PRIMARY KEY,
        "due_date_reminders" BOOLEAN NOT NULL DEFAULT TRUE,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "notification_preferences"`);
  }
}
