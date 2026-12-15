import { SetMetadata } from '@nestjs/common';

export const REQUIRE_LIBRARY_STAFF_KEY = 'require_library_staff';

/**
 * Restricts a route to staff of the library in `:libraryId`:
 * org OWNER/ADMIN, or a LIBRARIAN of that library. Enforced by LibraryAccessGuard.
 */
export const RequireLibraryStaff = () => SetMetadata(REQUIRE_LIBRARY_STAFF_KEY, true);
