import { OrgRole, StaffPermission } from '@library/contracts';
import { useAuth } from '../../context/AuthContext';

/**
 * Asks what the signed-in person may do in the open library: `can('CHECKOUT')` is true for library
 * staff and for a custom role with that permission, `can()` for library staff only.
 * The API enforces this too; this only shapes the UI.
 */
export function useCan() {
  const { currentRole, activeLibrary } = useAuth();
  const isStaff = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN || activeLibrary?.role === 'LIBRARIAN';
  return (...permissions: StaffPermission[]): boolean =>
    isStaff || permissions.some((p) => activeLibrary?.permissions?.includes(p));
}

/** What librarians can't do either: owners, admins, and a custom role with the permission. */
export function useAdminOr(permission: StaffPermission): boolean {
  const { currentRole, activeLibrary } = useAuth();
  const isAdmin = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  return isAdmin || (activeLibrary?.role === 'READER' && !!activeLibrary.permissions?.includes(permission));
}
