import { STAFF_PERMISSIONS } from '@library/contracts';
import { ROUTE_ACCESS } from '../test/helpers/route-access';
import { apiRoutes } from '../test/helpers/routes';

const sorted = (names: string[]) => [...names].sort();

describe('who may use which route', () => {
  const library = apiRoutes().filter((r) => r.path.includes(':orgId/libraries/:libraryId'));

  it('checks sign-in, organization and library, in that order, on every library route', () => {
    expect(library.length).toBeGreaterThan(150);
    const wrong = library.filter((r) => r.guards.slice(0, 3).join() !== 'JwtAuthGuard,OrgRoleGuard,LibraryAccessGuard');
    expect(wrong.map((r) => r.name)).toEqual([]);
  });

  it('matches the list decided in route-access.ts', () => {
    const open = library.filter((r) => !r.orgRoles && !r.staffOr && !r.adminOr);
    expect(sorted(open.map((r) => r.name))).toEqual(sorted(ROUTE_ACCESS.members));
    expect(sorted(library.filter((r) => r.orgRoles).map((r) => r.name))).toEqual(sorted(ROUTE_ACCESS.admins));
    const staff = library.filter((r) => !r.orgRoles && r.staffOr?.length === 0);
    expect(sorted(staff.map((r) => r.name))).toEqual(sorted(ROUTE_ACCESS.staffOnly));
    const byPermission = library.filter((r) => !r.orgRoles && (r.adminOr ?? r.staffOr)?.length);
    expect(sorted(byPermission.map((r) => `${(r.adminOr ?? r.staffOr)!.join(' ')}: ${r.name}${r.adminOr ? ' (not librarians)' : ''}`))).toEqual(
      sorted(Object.entries(ROUTE_ACCESS.permissions).flatMap(([p, names]) => names.map((n) => `${p}: ${n}`))),
    );
  });

  it('gives every permission something to do', () => {
    const used = Object.keys(ROUTE_ACCESS.permissions).flatMap((p) => p.split(' '));
    expect(STAFF_PERMISSIONS.filter((p) => !used.includes(p))).toEqual([]);
  });
});
