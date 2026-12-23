import { MigrationInterface, QueryRunner } from 'typeorm';

/** An organization offered to one of its members by its owner; at most one at a time. Gone once it is answered. */
export class AddOwnershipOffers1700000000009 implements MigrationInterface {
  name = 'AddOwnershipOffers1700000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ownership_offers" (
        "organization_id" UUID PRIMARY KEY REFERENCES "organizations"("organization_id") ON DELETE CASCADE,
        "from_user_id" UUID NOT NULL REFERENCES "users"("user_id") ON DELETE CASCADE,
        "to_user_id" UUID NOT NULL REFERENCES "users"("user_id") ON DELETE CASCADE,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "expires_at" TIMESTAMPTZ NOT NULL,
        CHECK ("from_user_id" <> "to_user_id")
      );
      CREATE INDEX IF NOT EXISTS "idx_ownership_offers_from" ON "ownership_offers"("from_user_id");
      CREATE INDEX IF NOT EXISTS "idx_ownership_offers_to" ON "ownership_offers"("to_user_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ownership_offers"`);
  }
}
