/** Categories that say by themselves that a book is for children, as catalogues word them. */
const CHILDRENS_CATEGORY = String.raw`\m(children|childrens|kids|picture books?|juvenile (fiction|nonfiction|literature))\M`;

/**
 * SQL for who a book is meant for: what staff chose, or CHILDREN if a category says so, or NULL.
 * `book` is the alias of "books" in the query.
 */
export const audienceSql = (book: string) => `COALESCE(${book}."audience", CASE WHEN EXISTS (
  SELECT 1 FROM "book_categories" "abc" JOIN "categories" "ac" USING ("category_id")
  WHERE "abc"."book_id" = ${book}."book_id" AND "ac"."name" ~* '${CHILDRENS_CATEGORY}') THEN 'CHILDREN' END)`;
