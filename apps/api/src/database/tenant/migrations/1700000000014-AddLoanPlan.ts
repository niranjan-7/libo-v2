import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The membership plan a book was borrowed under, which its late fines follow. Kept with the loan, so
 * that leaving a plan doesn't add fines for days it made cheaper.
 */
export class AddLoanPlan1700000000014 implements MigrationInterface {
  name = 'AddLoanPlan1700000000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "plan_id" UUID NULL REFERENCES "membership_plans"("plan_id") ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS "idx_loans_plan" ON "loans"("plan_id") WHERE "plan_id" IS NOT NULL;
      UPDATE "loans" l SET "plan_id" = m."plan_id" FROM "library_memberships" m
      WHERE m."library_id" = l."library_id" AND m."user_id" = l."reader_user_id" AND m."plan_id" IS NOT NULL
        AND l."status" IN ('ACTIVE', 'OVERDUE') AND l."plan_id" IS NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "loans" DROP COLUMN IF EXISTS "plan_id"`);
  }
}
