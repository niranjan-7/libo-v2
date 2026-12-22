import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ranked catalog search. "book_search" holds the words of each book, kept up to date by triggers, because
 * they come from five tables and books are written in several places. What a reader typed becomes a query
 * in catalog_query(), the one place that decides what matches; the catalog and saved-search alerts share it.
 */
export class AddCatalogSearch1700000000012 implements MigrationInterface {
  name = 'AddCatalogSearch1700000000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Both can be installed by a database's owner, without a superuser.
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pg_trgm"`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "unaccent"`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "book_search" (
        "book_id" UUID PRIMARY KEY REFERENCES "books"("book_id") ON DELETE CASCADE,
        "document" TSVECTOR NOT NULL,
        -- The title in lower case without accents, for suggestions and typos
        "title_key" TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_book_search_document" ON "book_search" USING GIN ("document");
      CREATE INDEX IF NOT EXISTS "idx_book_search_title" ON "book_search" USING GIN ("title_key" gin_trgm_ops);
    `);

    // 'simple' keeps every word as it is, in any language; 'english' adds word stems ("stories" finds "story").
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION refresh_book_search("ids" UUID[]) RETURNS VOID LANGUAGE sql AS $$
        INSERT INTO "book_search" ("book_id", "document", "title_key")
        SELECT x."book_id",
               setweight(to_tsvector('simple', x."title") || to_tsvector('english', x."title") || to_tsvector('simple', x."isbns"), 'A')
               || setweight(to_tsvector('simple', x."authors"), 'B')
               || setweight(to_tsvector('simple', x."more") || to_tsvector('english', x."more"), 'C')
               || setweight(to_tsvector('simple', x."synopsis") || to_tsvector('english', x."synopsis"), 'D'),
               LOWER(x."title")
        FROM (
          SELECT b."book_id", unaccent(b."title") AS "title", unaccent(COALESCE(b."synopsis", '')) AS "synopsis",
                 unaccent(COALESCE((SELECT string_agg(a."name", ' ') FROM "book_authors" ba JOIN "authors" a USING ("author_id")
                                    WHERE ba."book_id" = b."book_id"), '')) AS "authors",
                 unaccent(COALESCE(b."subtitle", '') || ' ' || COALESCE((
                   SELECT string_agg(c."name", ' ') FROM "book_categories" bc JOIN "categories" c USING ("category_id")
                   WHERE bc."book_id" = b."book_id"), '')) AS "more",
                 COALESCE((SELECT string_agg(regexp_replace(e."isbn", '[^0-9Xx]', '', 'g'), ' ') FROM "book_editions" e
                           WHERE e."book_id" = b."book_id"), '') AS "isbns"
          FROM "books" b WHERE b."book_id" = ANY("ids")
        ) x
        ON CONFLICT ("book_id") DO UPDATE SET "document" = EXCLUDED."document", "title_key" = EXCLUDED."title_key"
      $$;
    `);

    // Every word has to match, as the start of a word or by its stem. Little words like "the" only count
    // when nothing else was typed. An ISBN may have dashes or spaces.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION catalog_query("typed" TEXT) RETURNS TSQUERY LANGUAGE sql STABLE AS $$
        WITH "words" AS (
          SELECT DISTINCT "word", LENGTH("word") > 1 AND numnode(plainto_tsquery('english', "word")) > 0 AS "strong"
          FROM regexp_split_to_table(
            LOWER(unaccent(CASE WHEN TRIM("typed") ~ '^[0-9Xx][0-9Xx -]{7,}$' THEN regexp_replace("typed", '[ -]', '', 'g') ELSE "typed" END)),
            '[[:space:]!-/:-@\\[-\`{-~“”‘’–—]+') AS "word"
          WHERE "word" <> ''
        )
        SELECT string_agg('(' || (to_tsquery('simple', '''' || "word" || ''':*') || plainto_tsquery('english', "word"))::text || ')', ' & ')::tsquery
        FROM "words" WHERE "strong" OR NOT EXISTS (SELECT 1 FROM "words" WHERE "strong")
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION book_search_of_book() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM refresh_book_search(ARRAY[COALESCE(NEW."book_id", OLD."book_id")]);
        RETURN NULL;
      END $$;
      CREATE OR REPLACE FUNCTION book_search_of_author() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM refresh_book_search(ARRAY(SELECT "book_id" FROM "book_authors" WHERE "author_id" = NEW."author_id"));
        RETURN NULL;
      END $$;
      CREATE OR REPLACE FUNCTION book_search_of_category() RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM refresh_book_search(ARRAY(SELECT "book_id" FROM "book_categories" WHERE "category_id" = NEW."category_id"));
        RETURN NULL;
      END $$;

      CREATE TRIGGER "book_search_books" AFTER INSERT OR UPDATE OF "title", "subtitle", "synopsis" ON "books"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_book();
      CREATE TRIGGER "book_search_book_authors" AFTER INSERT OR DELETE ON "book_authors"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_book();
      CREATE TRIGGER "book_search_book_categories" AFTER INSERT OR DELETE ON "book_categories"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_book();
      CREATE TRIGGER "book_search_editions" AFTER INSERT OR DELETE OR UPDATE OF "isbn" ON "book_editions"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_book();
      CREATE TRIGGER "book_search_authors" AFTER UPDATE OF "name" ON "authors"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_author();
      CREATE TRIGGER "book_search_categories" AFTER UPDATE OF "name" ON "categories"
        FOR EACH ROW EXECUTE FUNCTION book_search_of_category();
    `);

    await queryRunner.query(`SELECT refresh_book_search(ARRAY(SELECT "book_id" FROM "books"))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const triggers = {
      books: 'books', book_authors: 'book_authors', book_categories: 'book_categories', editions: 'book_editions', authors: 'authors',
      categories: 'categories',
    };
    for (const [name, table] of Object.entries(triggers)) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS "book_search_${name}" ON "${table}"`);
    }
    for (const name of ['book_search_of_book()', 'book_search_of_author()', 'book_search_of_category()', 'catalog_query(TEXT)', 'refresh_book_search(UUID[])']) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${name}`);
    }
    await queryRunner.query(`DROP TABLE IF EXISTS "book_search"`);
  }
}
