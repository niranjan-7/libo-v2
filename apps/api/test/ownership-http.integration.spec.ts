/** Handing an organization over to another member. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { changeOwner } from '../src/modules/organizations/change-owner';
import { OwnershipService } from '../src/modules/organizations/ownership.service';
import { TenantConnectionService } from '../src/modules/tenant-connection/tenant-connection.service';

const PASSWORD = 'Password123!';

describe('Handing over an organization', () => {
  let fx: HttpFixture;
  let control: DataSource;
  let tenant: DataSource;

  const call = (user: TestUser, method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
    fx.api()[method](`/api/v1${path}`).set(fx.auth(user)).send(body);
  const org = (path: string) => `/organizations/${fx.orgId}${path}`;
  const offer = (from: TestUser, to: TestUser, password = PASSWORD) =>
    call(from, 'post', org('/ownership-offer'), { userId: to.userId, password });
  /** Past the limit on password attempts, which this many offers would run into. */
  const offered = (from: TestUser, to: TestUser) => fx.app.get(OwnershipService).offer(fx.orgId, from.userId, to.userId);
  const roles = async () => {
    const rows = await control.query(`SELECT "user_id", "role" FROM "org_memberships" WHERE "organization_id" = $1`, [fx.orgId]);
    return (user: TestUser) => rows.find((r: any) => r.user_id === user.userId)?.role;
  };
  const news = (user: TestUser) =>
    tenant
      .query(`SELECT "event_type" AS t FROM "notifications" WHERE "user_id" = $1 AND "event_type" LIKE 'OWNERSHIP%' ORDER BY "created_at"`, [user.userId])
      .then((rows) => rows.map((r: any) => r.t));

  beforeAll(async () => {
    fx = await createHttpFixture('ownership');
    control = fx.app.get(DataSource);
    tenant = await fx.app.get(TenantConnectionService).getTenantConnection(fx.orgId);
  }, 60_000);
  afterEach(() => control.query(`DELETE FROM "ownership_offers" WHERE "organization_id" = $1`, [fx.orgId]));
  afterAll(() => fx?.teardown());

  it('can only be offered by the owner, with their password, to an active member', async () => {
    await offer(fx.admin, fx.librarian).expect(403);
    await offer(fx.otherOwner, fx.librarian).expect(403);
    await offer(fx.owner, fx.librarian, 'wrong').expect(403);
    await offer(fx.owner, fx.owner).expect(400);
    await offer(fx.owner, fx.otherOwner).expect(404);

    await control.query(`UPDATE "org_memberships" SET "status" = 'SUSPENDED' WHERE "organization_id" = $1 AND "user_id" = $2`, [fx.orgId, fx.readerB.userId]);
    await offer(fx.owner, fx.readerB).expect(400);
    await control.query(`UPDATE "org_memberships" SET "status" = 'ACTIVE' WHERE "organization_id" = $1 AND "user_id" = $2`, [fx.orgId, fx.readerB.userId]);
    await control.query(`UPDATE "users" SET "status" = 'INVITED' WHERE "user_id" = $1`, [fx.readerB.userId]);
    await offer(fx.owner, fx.readerB).expect(400);
    await control.query(`UPDATE "users" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [fx.readerB.userId]);
  });

  it('is offered to one person at a time, and is seen by the two of them only', async () => {
    const { body } = await offer(fx.owner, fx.librarian).expect(201);
    expect(body).toMatchObject({ organizationId: fx.orgId, fromUserId: fx.owner.userId, toUserId: fx.librarian.userId });
    await offer(fx.owner, fx.admin).expect(409);
    expect((await call(fx.owner, 'get', '/ownership-offers').expect(200)).body).toHaveLength(1);
    expect((await call(fx.librarian, 'get', '/ownership-offers').expect(200)).body).toHaveLength(1);
    expect((await call(fx.admin, 'get', '/ownership-offers').expect(200)).body).toEqual([]);

    // Nobody else can answer it, and nothing has changed yet.
    await call(fx.admin, 'post', org('/ownership-offer/accept')).expect(404);
    await call(fx.owner, 'post', org('/ownership-offer/accept')).expect(404);
    await call(fx.admin, 'delete', org('/ownership-offer')).expect(404);
    expect((await roles())(fx.owner)).toBe('OWNER');
  });

  it('can be taken back, declined, or run out', async () => {
    await offered(fx.owner, fx.admin);
    await call(fx.owner, 'delete', org('/ownership-offer')).expect(204);
    await call(fx.admin, 'post', org('/ownership-offer/accept')).expect(404);

    await offered(fx.owner, fx.admin);
    await call(fx.admin, 'delete', org('/ownership-offer')).expect(204);
    expect(await news(fx.owner)).toEqual(['OWNERSHIP_DECLINED']);

    await offered(fx.owner, fx.admin);
    await control.query(`UPDATE "ownership_offers" SET "expires_at" = NOW() WHERE "organization_id" = $1`, [fx.orgId]);
    await call(fx.admin, 'post', org('/ownership-offer/accept')).expect(404);
    expect((await call(fx.admin, 'get', '/ownership-offers').expect(200)).body).toEqual([]);
    await offered(fx.owner, fx.librarian); // the one that ran out isn't in the way
  });

  it('cannot be taken over by a member suspended since', async () => {
    await offered(fx.owner, fx.readerB);
    await call(fx.owner, 'patch', org(`/members/${fx.readerB.userId}`), { status: 'SUSPENDED' }).expect(200);
    await call(fx.readerB, 'post', org('/ownership-offer/accept')).expect(403);
    await call(fx.owner, 'patch', org(`/members/${fx.readerB.userId}`), { status: 'ACTIVE' }).expect(200);
  });

  it('never leaves the organization without an owner by another way', async () => {
    await call(fx.owner, 'patch', org(`/members/${fx.owner.userId}`), { status: 'SUSPENDED' }).expect(400);
    await call(fx.owner, 'patch', org(`/members/${fx.owner.userId}`), { role: 'ADMIN' }).expect(400);
    await call(fx.owner, 'post', org('/invitations'), { email: 'second@access-test.local', proposedRole: 'OWNER' }).expect(400);
  });

  it('makes a reader the owner and the owner an admin, even when accepted twice at once', async () => {
    await offered(fx.owner, fx.readerA);
    expect(await news(fx.readerA)).toEqual(['OWNERSHIP_OFFERED']);
    const answers = await Promise.all([1, 2].map(() => call(fx.readerA, 'post', org('/ownership-offer/accept'))));
    expect(answers.map((a) => a.status).sort()).toEqual([204, 404]);

    const role = await roles();
    expect([role(fx.readerA), role(fx.owner), role(fx.admin)]).toEqual(['OWNER', 'ADMIN', 'ADMIN']);
    const [{ role: branchRole }] = await tenant.query(`SELECT "role" FROM "library_memberships" WHERE "user_id" = $1`, [fx.readerA.userId]);
    expect(branchRole).toBe('LIBRARIAN');
    expect(await news(fx.owner)).toContain('OWNERSHIP_ACCEPTED');
    const [{ n }] = await control.query(
      `SELECT COUNT(*)::int AS n FROM "control_plane_audit_logs" WHERE "organization_id" = $1 AND "action" = 'OWNER_CHANGED'`,
      [fx.orgId],
    );
    expect(n).toBe(1);

    // The new owner is in charge at once; the old one no longer is, and is free to delete their account.
    await call(fx.owner, 'patch', org(`/members/${fx.readerA.userId}`), { role: 'READER' }).expect(403);
    await offer(fx.owner, fx.admin).expect(403);
    expect((await call(fx.owner, 'get', '/account/deletion').expect(200)).body.blockers).toEqual([]);
    expect((await call(fx.readerA, 'get', '/account/deletion').expect(200)).body.blockers.join()).toContain('Hand it over');
    await call(fx.readerA, 'patch', org(`/members/${fx.owner.userId}`), { role: 'LIBRARIAN' }).expect(200);
  });

  it('forgets an offer when the person it was made to deletes their account', async () => {
    await offered(fx.readerA, fx.readerB);
    await call(fx.readerB, 'post', '/account/delete', { password: PASSWORD }).expect(204);
    expect((await call(fx.readerA, 'get', '/ownership-offers').expect(200)).body).toEqual([]);
  });

  it('can be settled by the operator, to an active member only', async () => {
    const change = (user: TestUser) =>
      control.transaction((db) => changeOwner(db, { organizationId: fx.orgId, newOwnerId: user.userId, actorId: user.userId, how: 'OPERATOR' }));
    expect(await change(fx.otherOwner)).toBe(false);
    expect(await change(fx.admin)).toBe(true);
    expect(await change(fx.admin)).toBe(false);
    const role = await roles();
    expect([role(fx.admin), role(fx.readerA)]).toEqual(['OWNER', 'ADMIN']);
  });
});
