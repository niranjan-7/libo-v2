import { BadRequestException, NotFoundException } from '@nestjs/common';

interface Db {
  query(sql: string, params?: unknown[]): Promise<any>;
}

export const ADULT_AGE = 18;

/** SQL: whether a "family_links" row still counts. The parent's say ends the day the child is an adult. */
export const linkHolds = (link: string) => `${link}."adult_on" > CURRENT_DATE`;
/** SQL: whether someone is a child under a parent's account. */
export const isLinkedChild = (userColumn: string) =>
  `EXISTS (SELECT 1 FROM "family_links" "fl" WHERE "fl"."child_user_id" = ${userColumn} AND ${linkHolds('"fl"')})`;

export interface Person {
  userId: string;
  name: string;
}

export async function hasGuardian(db: Db, userId: string): Promise<boolean> {
  const [{ linked }] = await db.query(`SELECT ${isLinkedChild('$1::uuid')} AS "linked"`, [userId]);
  return linked;
}

/** The caller, then the children they look after who have a card at this library. */
export async function familyOf(db: Db, libraryId: string, userId: string): Promise<Person[]> {
  return db.query(
    `SELECT u."id" AS "userId", COALESCE(p."display_name", 'Library member') AS "name"
     FROM (SELECT $2::uuid AS "id", 0 AS "place"
           UNION ALL
           SELECT f."child_user_id", 1 FROM "family_links" f
           JOIN "library_memberships" m ON m."user_id" = f."child_user_id" AND m."library_id" = $1 AND m."status" = 'ACTIVE'
           WHERE f."guardian_user_id" = $2 AND ${linkHolds('f')}) u
     LEFT JOIN "reader_profiles" p ON p."user_id" = u."id"
     ORDER BY u."place", p."display_name"`,
    [libraryId, userId],
  );
}

/** Refuses unless the person is the caller, or a child they look after with a card here. */
export async function requireSelfOrChild(db: Db, libraryId: string, callerId: string, userId: string): Promise<Person> {
  const person = (await familyOf(db, libraryId, callerId)).find((p) => p.userId === userId);
  if (!person) throw new NotFoundException("This isn't one of your children's cards.");
  return person;
}

export interface ReaderChildLimits {
  maxLoans: number | null;
  childrenOnly: boolean;
}

export async function childLimits(db: Db, userId: string): Promise<ReaderChildLimits> {
  const [row] = await db.query(
    `SELECT "max_loans" AS "maxLoans", "children_only" AS "childrenOnly" FROM "family_links" f WHERE "child_user_id" = $1 AND ${linkHolds('f')}`,
    [userId],
  );
  return row ?? { maxLoans: null, childrenOnly: false };
}

/** The parent's limit holds everywhere, at the desk and the kiosk too. */
export async function requireAllowedBook(db: Db, audience: string, limits: { childrenOnly: boolean }, bookId: string) {
  if (!limits.childrenOnly) return;
  const [book] = await db.query(`SELECT ${audience} AS "audience" FROM "books" b WHERE b."book_id" = $1`, [bookId]);
  if (book?.audience !== 'CHILDREN') {
    throw new BadRequestException("This card is only for children's books. The parent who looks after it chose that.");
  }
}

/** Who should hear about it: the parent, for a child without a sign-in of their own. */
export async function managingGuardian(db: Db, userId: string): Promise<{ guardianId: string; childName: string } | null> {
  const [row] = await db.query(
    `SELECT f."guardian_user_id" AS "guardianId", COALESCE(p."display_name", 'Your child') AS "childName"
     FROM "family_links" f LEFT JOIN "reader_profiles" p ON p."user_id" = f."child_user_id"
     WHERE f."child_user_id" = $1 AND NOT f."own_sign_in" AND ${linkHolds('f')}`,
    [userId],
  );
  return row ?? null;
}
