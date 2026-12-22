import { SetMetadata } from '@nestjs/common';
import { StaffPermission } from '@library/contracts';

export const REQUIRE_LIBRARY_STAFF_KEY = 'require_library_staff';
export const REQUIRE_ADMIN_OR_KEY = 'require_admin_or';

/**
 * Restricts a route to staff of the library in `:libraryId`: org OWNER/ADMIN, a LIBRARIAN of
 * that library, or a member whose custom role has one of the given permissions. Without
 * permissions no custom role gets in. Enforced by LibraryAccessGuard.
 */
export const RequireLibraryStaff = (...permissions: StaffPermission[]) => SetMetadata(REQUIRE_LIBRARY_STAFF_KEY, permissions);

/** The same for what librarians can't do: org OWNER/ADMIN, or a custom role with one of the permissions. */
export const RequireAdminOr = (...permissions: StaffPermission[]) => SetMetadata(REQUIRE_ADMIN_OR_KEY, permissions);
