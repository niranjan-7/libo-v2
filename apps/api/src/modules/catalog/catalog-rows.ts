import { EntityManager } from 'typeorm';

/** Name match ignoring case; creates the row when there is none. Names are unique for publishers and categories. */
export async function findOrCreate(em: EntityManager, table: 'authors' | 'publishers' | 'categories', idCol: string, name: string): Promise<string> {
  const [found] = await em.query(`SELECT "${idCol}" AS id FROM "${table}" WHERE LOWER("name") = LOWER($1) LIMIT 1`, [name]);
  if (found) return found.id;
  const conflict = table === 'authors' ? '' : `ON CONFLICT ("name") DO UPDATE SET "name" = EXCLUDED."name"`;
  const [created] = await em.query(`INSERT INTO "${table}" ("name") VALUES ($1) ${conflict} RETURNING "${idCol}" AS id`, [name]);
  return created.id;
}

/** Next CP-xxxxx barcodes for this library. The lock keeps two callers from taking the same numbers. */
export async function addCopies(
  em: EntityManager, libraryId: string, editionId: string, shelfId: string, count: number, { referenceOnly = false } = {},
): Promise<string[]> {
  await em.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`copy-barcodes:${libraryId}`]);
  const [{ max }] = await em.query(
    `SELECT COALESCE(MAX(SUBSTRING("barcode" FROM 4)::int), 0) AS max
     FROM "book_copies" WHERE "library_id" = $1 AND "barcode" ~ '^CP-[0-9]{1,9}$'`,
    [libraryId],
  );
  const barcodes = Array.from({ length: count }, (_, i) => `CP-${String(Number(max) + i + 1).padStart(5, '0')}`);
  for (const barcode of barcodes) {
    await em.query(
      `INSERT INTO "book_copies" ("library_id", "edition_id", "barcode", "status", "condition", "home_location_id", "current_location_id", "reference_only")
       VALUES ($1, $2, $3, 'AVAILABLE', 'NEW', $4, $4, $5)`,
      [libraryId, editionId, barcode, shelfId, referenceOnly],
    );
  }
  return barcodes;
}
