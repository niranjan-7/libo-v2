import { OrgRole, StaffPermission } from '@library/contracts';
import { useAuth } from '../../context/AuthContext';
import type { LibraryRole } from './navigation';

const NO_PERMISSIONS: StaffPermission[] = [];

export interface AccessibleLibrary {
  libraryId: string;
  name: string;
  slug: string;
  orgName: string;
  orgId: string;
  role: LibraryRole;
  timezone?: string;
}

/**
 * Libraries the signed-in user can enter (as org owner/admin or as a library
 * member) and their role in the currently selected library.
 */
export function useLibraryModel() {
  const { organizations, myLibraries, currentOrg, currentLibrary, currentRole, activeLibrary, isReaderOnly } = useAuth();

  const accessibleLibraries: AccessibleLibrary[] = [];
  organizations.forEach((org) => {
    org.libraries.forEach((lib) => {
      accessibleLibraries.push({
        libraryId: lib.libraryId,
        name: lib.name,
        slug: lib.slug,
        orgName: org.organization.name,
        orgId: org.organization.organizationId,
        role: org.role === OrgRole.OWNER ? 'OWNER' : org.role === OrgRole.ADMIN ? 'ADMIN' : 'READER',
        timezone: lib.timezone,
      });
    });
  });
  myLibraries.forEach((myLib) => {
    const existing = accessibleLibraries.find((l) => l.libraryId === myLib.libraryId);
    if (!existing) {
      accessibleLibraries.push({
        libraryId: myLib.libraryId,
        name: myLib.libraryName,
        slug: myLib.librarySlug,
        orgName:
          organizations.find((o) => o.organization.organizationId === myLib.organizationId)?.organization.name ||
          'Library Platform',
        orgId: myLib.organizationId,
        role: myLib.role === 'LIBRARIAN' ? 'LIBRARIAN' : 'READER',
      });
    } else if (myLib.role === 'LIBRARIAN' && existing.role === 'READER') {
      existing.role = 'LIBRARIAN';
    }
  });

  let effectiveRole: LibraryRole = 'READER';
  if (currentRole === OrgRole.OWNER) effectiveRole = 'OWNER';
  else if (currentRole === OrgRole.ADMIN) effectiveRole = 'ADMIN';
  else if (activeLibrary?.role === 'LIBRARIAN') effectiveRole = 'LIBRARIAN';

  // From a role the library made itself; only a reader's counts.
  const permissions = effectiveRole === 'READER' ? (activeLibrary?.permissions ?? NO_PERMISSIONS) : NO_PERMISSIONS;
  const roleLabel = (effectiveRole === 'READER' && activeLibrary?.customRole) || effectiveRole;

  const canManageLibraries = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  const libraryCount = currentOrg?.libraries.length || 0;

  const currentBranchName = isReaderOnly
    ? activeLibrary?.libraryName || accessibleLibraries[0]?.name || 'Library Branch'
    : currentLibrary?.name || accessibleLibraries[0]?.name || 'Library Branch';
  const currentBranchSlug = isReaderOnly
    ? activeLibrary?.librarySlug || accessibleLibraries[0]?.slug || ''
    : currentLibrary?.slug || accessibleLibraries[0]?.slug || '';

  return {
    accessibleLibraries,
    effectiveRole,
    permissions,
    roleLabel,
    canManageLibraries,
    libraryCount,
    isLibraryLimitReached: libraryCount >= 3,
    currentBranchName,
    currentBranchSlug,
  };
}
