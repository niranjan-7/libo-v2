import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Indexes for foreign-key columns that had none (found by an audit of pg_constraint
 * against pg_index). Without them, joins and lookups by these columns scan the
 * whole table, and deleting a parent row scans every child table: fine with demo
 * data, slow once a library has tens of thousands of copies, loans and reviews.
 */
export const FOREIGN_KEY_INDEXES: Array<[table: string, column: string]> = [
  ['system_audit_logs', 'library_id'],
  ['book_authors', 'author_id'],
  ['book_categories', 'category_id'],
  ['book_editions', 'book_id'],
  ['book_editions', 'publisher_id'],
  ['locations', 'floor_id'],
  ['locations', 'parent_location_id'],
  ['book_copies', 'current_location_id'],
  ['book_copies', 'edition_id'],
  ['book_copies', 'home_location_id'],
  ['spatial_layouts', 'linked_location_id'],
  ['spatial_layouts', 'version_id'],
  ['reservations', 'edition_id'],
  ['loans', 'library_id'],
  ['fines', 'library_id'],
  ['wallet_transactions', 'fine_id'],
  ['wallet_transactions', 'loan_id'],
  ['wallet_transactions', 'wallet_id'],
  ['notifications', 'library_id'],
  ['notification_deliveries', 'notification_id'],
  ['reviews', 'book_id'],
  ['review_comments', 'review_id'],
  ['collection_books', 'book_id'],
  ['reader_badges', 'badge_id'],
];

const indexName = (table: string, column: string) => `idx_${table}_${column}`;

export class AddForeignKeyIndexes1700000000004 implements MigrationInterface {
  name = 'AddForeignKeyIndexes1700000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column] of FOREIGN_KEY_INDEXES) {
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "${indexName(table, column)}" ON "${table}" ("${column}")`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column] of FOREIGN_KEY_INDEXES) {
      await queryRunner.query(`DROP INDEX IF EXISTS "${indexName(table, column)}"`);
    }
  }
}
