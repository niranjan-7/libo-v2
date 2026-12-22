import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** The browser shrinks photos to well under this before sending them. */
export const MAX_PHOTO_BYTES = 600_000;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** What the file really is, whatever its sender calls it. */
export function photoType(image: Buffer): string | null {
  if (image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (image.toString('latin1', 0, 4) === 'RIFF' && image.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Adds the photo to a condition entry the same person made within the last hour. */
export async function savePhoto(
  db: DataSource,
  entry: { libraryId: string; copyId: string; entryId: string; actorUserId: string },
  image: unknown,
): Promise<void> {
  const type = Buffer.isBuffer(image) ? photoType(image) : null;
  if (!type) throw new BadRequestException('Send a JPEG, PNG or WebP photo.');
  const [found] = await db.query(
    `SELECT 1 FROM "copy_history" WHERE "entry_id" = $1 AND "copy_id" = $2 AND "library_id" = $3
       AND "kind" = 'CONDITION' AND "actor_user_id" = $4 AND "created_at" > NOW() - INTERVAL '1 hour'`,
    [entry.entryId, entry.copyId, entry.libraryId, entry.actorUserId],
  );
  if (!found) throw new NotFoundException("That condition record isn't yours, or is too old to add a photo to.");
  const saved = await db.query(
    `INSERT INTO "copy_photos" ("entry_id", "mime_type", "image") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING "entry_id"`,
    [entry.entryId, type, image],
  );
  if (saved.length === 0) throw new ConflictException('That condition record already has a photo.');
}

export async function loadPhoto(db: DataSource, libraryId: string, copyId: string, entryId: string) {
  const [photo] = await db.query(
    `SELECT p."mime_type" AS "type", p."image" FROM "copy_photos" p JOIN "copy_history" h USING ("entry_id")
     WHERE h."entry_id" = $1 AND h."copy_id" = $2 AND h."library_id" = $3`,
    [entryId, copyId, libraryId],
  );
  if (!photo) throw new NotFoundException('There is no photo here.');
  return photo as { type: string; image: Buffer };
}
