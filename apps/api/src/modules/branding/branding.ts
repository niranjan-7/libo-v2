import { LibraryBrandingDto } from '@library/contracts';

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<any> };

export async function loadBranding(db: Queryable, libraryId: string): Promise<LibraryBrandingDto> {
  const [row] = await db.query(`SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = 'branding'`, [
    libraryId,
  ]);
  const { displayName = null, accent = null, logo = null } = row?.value ?? {};
  return { displayName, accent, logo };
}
