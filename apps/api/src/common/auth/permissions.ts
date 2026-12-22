import { STAFF_PERMISSIONS, StaffPermission } from '@library/contracts';
import type { LibraryAccess } from '../decorators/library-access.decorator';

/** Library staff may; someone with a custom role may if it has one of these permissions. */
export const can = (access: LibraryAccess, ...permissions: StaffPermission[]): boolean =>
  access.isStaff || permissions.some((p) => access.permissions.includes(p));

/** From the database. Anything unknown allows nothing. */
export const knownPermissions = (stored: string[] | null | undefined): StaffPermission[] =>
  STAFF_PERMISSIONS.filter((p) => stored?.includes(p));
