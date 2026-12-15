import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface LibraryAccess {
  libraryId: string;
  /** ADMIN means org OWNER/ADMIN acting in this library. */
  role: 'ADMIN' | 'LIBRARIAN' | 'READER';
  isStaff: boolean;
}

/** The caller's resolved access to the route's library (set by LibraryAccessGuard). */
export const CurrentLibraryAccess = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): LibraryAccess => {
    return ctx.switchToHttp().getRequest().libraryAccess;
  },
);
