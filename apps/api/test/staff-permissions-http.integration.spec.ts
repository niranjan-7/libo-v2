/** Custom roles: what each permission opens over HTTP, and that it opens nothing else. */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { STAFF_PERMISSIONS, StaffPermission } from '@library/contracts';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { ROUTE_ACCESS } from './helpers/route-access';
import { ApiRoute, apiRoutes } from './helpers/routes';

describe('Custom roles over HTTP', () => {
  let fx: HttpFixture;
  let db: DataSource;
  let helper: TestUser;

  const send = (user: TestUser, method: 'get' | 'post' | 'put' | 'delete' | 'patch', path: string, body?: object) => {
    const req = fx.api()[method](fx.libPath(fx.orgId, fx.lib1, path)).set(fx.auth(user));
    return body ? req.send(body) : req;
  };
  const createRole = async (name: string, permissions: StaffPermission[]) =>
    (await send(fx.admin, 'post', '/roles', { name, permissions }).expect(201)).body.roleId as string;
  const give = (user: TestUser, roleId: string | null) => send(fx.admin, 'put', `/members/${user.userId}/role`, { roleId });
  const setPermissions = (roleId: string, permissions: StaffPermission[]) =>
    db.query(`UPDATE "custom_roles" SET "permissions" = $2 WHERE "role_id" = $1`, [roleId, permissions]);

  beforeAll(async () => {
    fx = await createHttpFixture('perms');
    db = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
    helper = fx.readerA;
  }, 60_000);
  afterAll(() => fx?.teardown(), 60_000);

  describe('every staff and admin route', () => {
    const guarded = apiRoutes().filter((r) => r.path.startsWith('/organizations/:orgId/') && (r.staffOr || r.adminOr || r.orgRoles));
    /** With made-up ids and an empty body: past the guards that is a 400 or 404, or an empty list. */
    const call = async (route: ApiRoute, user?: TestUser): Promise<number> => {
      const path = route.path
        .replace(':orgId', fx.orgId)
        .replace(':libraryId', fx.lib1)
        .replace(':file', 'nothing.csv')
        .replace(/:[A-Za-z]+/g, () => randomUUID());
      const req = (fx.api() as any)[route.method](`/api/v1${path}`);
      return (await (user ? req.set(fx.auth(user)) : req)).status;
    };
    /** The routes that let this person in. */
    const opened = async (user?: TestUser) => {
      const names: string[] = [];
      for (const route of guarded) {
        const status = await call(route, user);
        // 503: no mail server in tests
        if (status >= 500 && status !== 503) throw new Error(`${route.name} answered ${status}`);
        if (![401, 403].includes(status)) names.push(route.name);
      }
      return names.sort();
    };
    const forPermissions = (...permissions: string[]) =>
      Object.entries(ROUTE_ACCESS.permissions)
        .filter(([key]) => key.split(' ').some((p) => permissions.includes(p)))
        .flatMap(([, names]) => names.map((n) => n.replace(' (not librarians)', '')))
        .sort();

    it('is closed to strangers and plain readers', async () => {
      expect(guarded.length).toBeGreaterThan(110);
      expect(await opened()).toEqual([]);
      expect(await opened(fx.readerB)).toEqual([]);
      expect(await opened(fx.otherOwner)).toEqual([]);
    }, 60_000);

    it.each(STAFF_PERMISSIONS)('opens to %s only where that permission is named', async (permission) => {
      const roleId = await createRole(`Only ${permission}`, [permission]);
      await give(helper, roleId).expect(204);
      expect(await opened(helper)).toEqual(forPermissions(permission));
    }, 60_000);

    it('stays as it was for librarians', async () => {
      const librarians = [
        ...ROUTE_ACCESS.staffOnly,
        ...Object.values(ROUTE_ACCESS.permissions).flat().filter((n) => !n.endsWith('(not librarians)')),
      ].sort();
      expect(await opened(fx.librarian)).toEqual(librarians);
    }, 60_000);
  });

  describe('a role', () => {
    let roleId: string;
    beforeAll(async () => {
      roleId = await createRole('Volunteer', ['CHECK_IN', 'CHECKOUT']);
    });
    beforeEach(async () => {
      await setPermissions(roleId, ['CHECK_IN', 'CHECKOUT']);
      await give(helper, roleId).expect(204);
    });

    it('is made and given only by owners and admins, and only for this library', async () => {
      const lib2 = (path: string) => fx.libPath(fx.orgId, fx.lib2, path);
      await send(fx.librarian, 'post', '/roles', { name: 'X', permissions: ['FINES'] }).expect(403);
      await send(fx.librarian, 'put', `/members/${fx.librarian.userId}/role`, { roleId }).expect(403);
      await send(fx.admin, 'post', '/roles', { name: 'volunteer', permissions: ['FINES'] }).expect(409);
      await send(fx.admin, 'post', '/roles', { name: 'Y', permissions: ['EVERYTHING'] }).expect(400);
      await send(fx.admin, 'post', '/roles', { name: 'Y', permissions: [] }).expect(400);
      await fx.api().get(lib2('/desk/today')).set(fx.auth(helper)).expect(403);
      await fx.api().put(lib2(`/roles/${roleId}`)).set(fx.auth(fx.admin)).send({ name: 'Y', permissions: ['FINES'] }).expect(404);
      await db.query(`INSERT INTO "library_memberships" ("library_id", "user_id", "role", "status") VALUES ($1, $2, 'READER', 'ACTIVE')`, [
        fx.lib2,
        helper.userId,
      ]);
      await fx.api().get(lib2('/desk/today')).set(fx.auth(helper)).expect(403);
      await fx.api().put(lib2(`/members/${helper.userId}/role`)).set(fx.auth(fx.admin)).send({ roleId }).expect(404);
    });

    it('goes only to readers who have signed in themselves', async () => {
      await give(fx.librarian, roleId).expect(400);
      await give(fx.owner, roleId).expect(400);
      await give(fx.otherOwner, roleId).expect(404);
      const email = `new-${Date.now()}@access-test.local`;
      await send(fx.librarian, 'post', '/members/import', { rows: [{ name: 'New Person', email }], sendEmails: false }).expect(200);
      const controlPlane = fx.app.get(DataSource);
      const [{ user_id: userId }] = await controlPlane.query(`SELECT "user_id" FROM "users" WHERE "email" = $1`, [email]);
      await send(fx.admin, 'put', `/members/${userId}/role`, { roleId }).expect(400);
      const promote = (role: string) =>
        fx.api().patch(`/api/v1/organizations/${fx.orgId}/members/${userId}`).set(fx.auth(fx.owner)).send({ role });
      await promote('LIBRARIAN').expect(400);
      await promote('ADMIN').expect(400);
      await controlPlane.query(`DELETE FROM "users" WHERE "user_id" = $1`, [userId]);
    });

    it('works at once when changed, taken away or removed', async () => {
      const today = () => send(helper, 'get', '/desk/today');
      const mine = async () =>
        (await fx.api().get('/api/v1/libraries/me').set(fx.auth(helper)).expect(200)).body.find((l: any) => l.libraryId === fx.lib1);
      await today().expect(200);
      expect(await mine()).toMatchObject({ role: 'READER', customRole: 'Volunteer', permissions: ['CHECK_IN', 'CHECKOUT'] });
      await send(fx.admin, 'put', `/roles/${roleId}`, { name: 'Volunteer', permissions: ['CATALOG'] }).expect(200);
      await today().expect(403);
      await setPermissions(roleId, ['CHECKOUT', 'SOMETHING_OLD' as StaffPermission]);
      expect((await mine()).permissions).toEqual(['CHECKOUT']);
      await give(helper, null).expect(204);
      await today().expect(403);
      const gone = await createRole('Short-lived', ['CHECKOUT']);
      await give(helper, gone).expect(204);
      await today().expect(200);
      await send(fx.admin, 'delete', `/roles/${gone}`).expect(204);
      await today().expect(403);
      expect(await mine()).toMatchObject({ customRole: null, permissions: [] });
    });

    it('does not come back after being a librarian for a while', async () => {
      const change = (body: object) =>
        fx.api().patch(`/api/v1/organizations/${fx.orgId}/members/${helper.userId}`).set(fx.auth(fx.owner)).send(body).expect(200);
      await change({ role: 'LIBRARIAN', targetLibraryId: fx.lib1 });
      await change({ role: 'READER', targetLibraryId: fx.lib1 });
      await send(helper, 'get', '/desk/today').expect(403);
    });

    it('stops with the membership', async () => {
      const change = (status: string) =>
        fx.api().patch(`/api/v1/organizations/${fx.orgId}/members/${helper.userId}`).set(fx.auth(fx.owner)).send({ status }).expect(200);
      await change('SUSPENDED');
      await send(helper, 'get', '/desk/today').expect(403);
      await change('ACTIVE');
      await send(helper, 'get', '/desk/today').expect(200);
    });

    it('sees other people only as far as its permissions reach', async () => {
      const [{ card_number: card }] = await db.query(`SELECT "card_number" FROM "library_memberships" WHERE "library_id" = $1 AND "user_id" = $2`, [
        fx.lib1,
        fx.readerB.userId,
      ]);
      const lookup = async (user: TestUser) => (await send(user, 'get', `/card/lookup/${card}`).expect(200)).body;
      expect((await lookup(helper)).email).toBeNull();
      expect((await lookup(fx.librarian)).email).toBe(fx.readerB.email);

      await send(fx.owner, 'post', '/fines', { readerUserId: fx.readerB.userId, fineType: 'DAMAGE_FEE', amount: 5 }).expect(201);
      const fines = async () => (await send(helper, 'get', '/fines').expect(200)).body.total;
      expect(await fines()).toBe(0); // only their own
      await setPermissions(roleId, ['FINES']);
      expect(await fines()).toBe(1);
      await send(helper, 'post', '/circulation/reservations', { editionId: randomUUID(), readerUserId: fx.readerB.userId }).expect(403);
    });

    it("can't be used to help oneself", async () => {
      await setPermissions(roleId, ['FINES', 'MEMBERS']);
      const fine = async (user: TestUser) =>
        (await send(fx.owner, 'post', '/fines', { readerUserId: user.userId, fineType: 'DAMAGE_FEE', amount: 5 }).expect(201)).body.fineId;
      const [own, theirs] = [await fine(helper), await fine(fx.readerB)];
      await send(helper, 'post', `/fines/${own}/waive`, { reason: 'Me' }).expect(403);
      await send(helper, 'post', '/fines/batch-waive', { fineIds: [theirs, own], reason: 'Both' }).expect(403);
      await send(helper, 'post', `/fines/${theirs}/waive`, { reason: 'Fair' }).expect(200);
      const request = (await send(helper, 'post', '/fines/waiver-requests', { fineIds: [own], message: 'Please' }).expect(201)).body;
      await send(helper, 'post', `/fines/waiver-requests/${request.requestId}/decide`, { decision: 'APPROVE' }).expect(403);
      await send(helper, 'put', `/members/${helper.userId}/plan`, { planId: null }).expect(403);
      await send(helper, 'put', `/members/${helper.userId}/role`, { roleId }).expect(403);
    });
  });
});
