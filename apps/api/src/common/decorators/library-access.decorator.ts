import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { StaffPermission } from '@library/contracts';

export interface LibraryAccess {
  libraryId: string;
  /** ADMIN means org OWNER/ADMIN acting in this library. */
  role: 'ADMIN' | 'LIBRARIAN' | 'READER';
  /** Owners, admins and librarians. Never true for a custom role: ask `can` about those. */
  isStaff: boolean;
  /** From the member's custom role */
  permissions: StaffPermission[];
}

/** The caller's resolved access to the route's library (set by LibraryAccessGuard). */
export const CurrentLibraryAccess = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): LibraryAccess => {
    return ctx.switchToHttp().getRequest().libraryAccess;
  },
);
