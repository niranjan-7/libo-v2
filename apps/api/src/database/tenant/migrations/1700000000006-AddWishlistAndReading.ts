import { MigrationInterface, QueryRunner } from 'typeorm';

/** Want-to-read lists, reading history choices and yearly reading goals. */
export class AddWishlistAndReading1700000000006 implements MigrationInterface {
  name = 'AddWishlistAndReading1700000000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // "waiting" is true from when no copy was on the shelf until the reader has been told one is back.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "wishlist_items" (
        "library_id" UUID NOT NULL REFERENCES "libraries"("library_id") ON DELETE CASCADE,
        "user_id" UUID NOT NULL,
        "book_id" UUID NOT NULL REFERENCES "books"("book_id") ON DELETE CASCADE,
        "waiting" BOOLEAN NOT NULL DEFAULT FALSE,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("library_id", "user_id", "book_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_wishlist_items_book" ON "wishlist_items"("book_id");
    `);
    await queryRunner.query(`
      ALTER TABLE "notification_preferences"
      ADD COLUMN IF NOT EXISTS "wishlist_alerts" BOOLEAN NOT NULL DEFAULT TRUE;
    `);

    // A reader with no row keeps their history.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reading_preferences" (
        "user_id" UUID PRIMARY KEY,
        "keep_history" BOOLEAN NOT NULL DEFAULT TRUE,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS "reading_goals" (
        "user_id" UUID NOT NULL,
        "year" INT NOT NULL,
        "target" INT NOT NULL CHECK ("target" BETWEEN 1 AND 1000),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("user_id", "year")
      );
    `);
    // False once the reader cleared it, or if it came back while their history was off.
    await queryRunner.query(`
      ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "in_reader_history" BOOLEAN NOT NULL DEFAULT TRUE;
    `);
    // Old loans lose their borrower (ReadingService.forgetOldBorrowers) but still count in statistics.
    await queryRunner.query(`ALTER TABLE "loans" ALTER COLUMN "reader_user_id" DROP NOT NULL;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Forgotten borrowers can't be brought back; the all-zero id stands in for them.
    await queryRunner.query(
      `UPDATE "loans" SET "reader_user_id" = '00000000-0000-0000-0000-000000000000' WHERE "reader_user_id" IS NULL`,
    );
    await queryRunner.query(`ALTER TABLE "loans" ALTER COLUMN "reader_user_id" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "loans" DROP COLUMN IF EXISTS "in_reader_history"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "reading_goals"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "reading_preferences"`);
    await queryRunner.query(`ALTER TABLE "notification_preferences" DROP COLUMN IF EXISTS "wishlist_alerts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "wishlist_items"`);
  }
}
