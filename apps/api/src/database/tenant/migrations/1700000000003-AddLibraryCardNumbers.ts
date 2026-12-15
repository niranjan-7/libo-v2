import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Digital library cards: every library membership gets a card number that the
 * circulation desk can scan. Cards are per library (libraries are independent),
 * so a reader in two libraries has two cards.
 *
 * Format: two groups of 5 Crockford base32 characters, e.g. "7K3QD-X9M2A".
 * The alphabet leaves out I, L, O and U so numbers read aloud or typed from a
 * printed card are unambiguous. Card numbers identify a member, they are not
 * secrets: looking one up is restricted to library staff.
 */
export class AddLibraryCardNumbers1700000000003 implements MigrationInterface {
  name = 'AddLibraryCardNumbers1700000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION generate_library_card_number() RETURNS TEXT AS $$
      DECLARE
        alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        result TEXT := '';
      BEGIN
        FOR i IN 1..10 LOOP
          result := result || substr(alphabet, 1 + floor(random() * 32)::int, 1);
        END LOOP;
        RETURN substr(result, 1, 5) || '-' || substr(result, 6, 5);
      END;
      $$ LANGUAGE plpgsql VOLATILE;
    `);

    await queryRunner.query(`ALTER TABLE "library_memberships" ADD COLUMN IF NOT EXISTS "card_number" VARCHAR(20)`);
    await queryRunner.query(
      `ALTER TABLE "library_memberships" ADD COLUMN IF NOT EXISTS "card_issued_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
    );
    // Existing members get a card now; new memberships get one from the column default.
    await queryRunner.query(
      `UPDATE "library_memberships" SET "card_number" = generate_library_card_number() WHERE "card_number" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "library_memberships" ALTER COLUMN "card_number" SET DEFAULT generate_library_card_number()`,
    );
    await queryRunner.query(`ALTER TABLE "library_memberships" ALTER COLUMN "card_number" SET NOT NULL`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_library_memberships_card_number" ON "library_memberships" ("card_number")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_library_memberships_card_number"`);
    await queryRunner.query(`ALTER TABLE "library_memberships" DROP COLUMN IF EXISTS "card_issued_at"`);
    await queryRunner.query(`ALTER TABLE "library_memberships" DROP COLUMN IF EXISTS "card_number"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS generate_library_card_number()`);
  }
}
