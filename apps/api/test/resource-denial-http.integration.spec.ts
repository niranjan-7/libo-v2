/**
 * HTTP-level denial tests for every major resource outside circulation:
 * organizations, invitations, access requests, fines, wallets, notifications,
 * floor plans, audit logs, background jobs and community content.
 *
 * Each block checks that the wrong role / wrong person / wrong organization is
 * refused, plus one allowed case so a blanket 403 can't pass by accident.
 */
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';

const FAKE_ID = '00000000-0000-4000-8000-000000000000';

describe('Resource-level denial over HTTP', () => {
  let fx: HttpFixture;
  let api: HttpFixture['api'];
  let auth: HttpFixture['auth'];
  let lib: HttpFixture['libPath'];
  let org: (path: string) => string;

  beforeAll(async () => {
    fx = await createHttpFixture('denial');
    api = fx.api;
    auth = fx.auth;
    lib = fx.libPath;
    org = (path: string) => `/api/v1/organizations/${fx.orgId}${path}`;
    // Seeds catalog + floor 1 for library 1
    await api().get(lib(fx.orgId, fx.lib1, '/catalog')).set(auth(fx.owner)).expect(200);
    await api().get(lib(fx.orgId, fx.lib1, '/floor-plan')).set(auth(fx.owner)).expect(200);
  }, 180000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  describe('organizations', () => {
    it('refuses organization details to non-members', async () => {
      await api().get(org('')).set(auth(fx.otherOwner)).expect(403);
    });

    it('keeps the member directory (names and emails) to owners and admins', async () => {
      await api().get(org('/members')).set(auth(fx.readerA)).expect(403);
      await api().get(org('/members')).set(auth(fx.librarian)).expect(403);
      await api().get(org('/members')).set(auth(fx.otherOwner)).expect(403);
      await api().get(org('/members')).set(auth(fx.admin)).expect(200);
    });

    it('refuses library creation, invitations and role changes to non-admins', async () => {
      for (const user of [fx.readerA, fx.librarian]) {
        await api().post(org('/libraries')).set(auth(user)).send({ name: 'X', slug: 'x-lib' }).expect(403);
        await api().get(org('/invitations')).set(auth(user)).expect(403);
        await api()
          .post(org('/invitations'))
          .set(auth(user))
          .send({ email: 'nobody@access-test.local', proposedRole: 'MEMBER' })
          .expect(403);
        await api().patch(org(`/members/${fx.readerB.userId}`)).set(auth(user)).send({ role: 'LIBRARIAN' }).expect(403);
      }
    });

    it('stops an admin from inviting admins or changing the owner', async () => {
      await api()
        .post(org('/invitations'))
        .set(auth(fx.admin))
        .send({ email: 'another-admin@access-test.local', proposedRole: 'ADMIN' })
        .expect(403);
      await api().patch(org(`/members/${fx.owner.userId}`)).set(auth(fx.admin)).send({ status: 'SUSPENDED' }).expect(403);
    });

    it('refuses cross-organization admin actions', async () => {
      await api().post(org('/libraries')).set(auth(fx.otherOwner)).send({ name: 'X', slug: 'x-lib' }).expect(403);
      await api()
        .post(org('/invitations'))
        .set(auth(fx.otherOwner))
        .send({ email: 'nobody@access-test.local', proposedRole: 'ADMIN' })
        .expect(403);
    });
  });

  describe('invitations', () => {
    it('only lets the invited email address accept an invitation', async () => {
      const invitee = await fx.register('invitee');
      const invite = await api()
        .post(org('/invitations'))
        .set(auth(fx.owner))
        .send({ email: invitee.email, proposedRole: 'ADMIN' })
        .expect(201);

      // Someone else holding the link must not become an admin
      await api().post('/api/v1/invitations/accept').set(auth(fx.readerB)).send({ token: invite.body.token }).expect(403);
      await api().get(org('/invitations')).set(auth(fx.readerB)).expect(403);

      await api()
        .post('/api/v1/invitations/accept')
        .set(auth(invitee))
        .send({ token: invite.body.token })
        .expect((r) => expect([200, 201]).toContain(r.status));
    });
  });

  describe('reader access requests', () => {
    let lib2RequestId: string;
    let lib1RequestId: string;

    beforeAll(async () => {
      const applicant = await fx.register('applicant');
      lib2RequestId = (
        await api().post(`/api/v1/libraries/${fx.lib2}/access-requests`).set(auth(applicant)).send({}).expect(201)
      ).body.requestId;
      const applicant2 = await fx.register('applicant2');
      lib1RequestId = (
        await api().post(`/api/v1/libraries/${fx.lib1}/access-requests`).set(auth(applicant2)).send({}).expect(201)
      ).body.requestId;
    });

    it('refuses the staff queue and approvals to readers', async () => {
      await api().get(lib(fx.orgId, fx.lib1, '/access-requests')).set(auth(fx.readerA)).expect(403);
      await api()
        .post(lib(fx.orgId, fx.lib1, `/access-requests/${lib1RequestId}/approve`))
        .set(auth(fx.readerA))
        .expect(403);
      await api()
        .post(lib(fx.orgId, fx.lib1, `/access-requests/${lib1RequestId}/reject`))
        .set(auth(fx.readerA))
        .send({})
        .expect(403);
    });

    it("refuses a librarian approvals for a library they don't staff", async () => {
      await api()
        .post(lib(fx.orgId, fx.lib2, `/access-requests/${lib2RequestId}/approve`))
        .set(auth(fx.librarian))
        .expect(403);
    });

    it("refuses another organization's owner", async () => {
      await api().get(lib(fx.orgId, fx.lib1, '/access-requests')).set(auth(fx.otherOwner)).expect(403);
    });

    it('lets the library librarian approve', async () => {
      await api()
        .post(lib(fx.orgId, fx.lib1, `/access-requests/${lib1RequestId}/approve`))
        .set(auth(fx.librarian))
        .expect(200);
    });
  });

  describe('fines and wallets', () => {
    let readerAFineId: string;

    beforeAll(async () => {
      await api()
        .post(lib(fx.orgId, fx.lib1, '/wallets/me/top-up'))
        .set(auth(fx.readerA))
        .send({ amount: 500 })
        .expect(200);
      readerAFineId = (
        await api()
          .post(lib(fx.orgId, fx.lib1, '/fines'))
          .set(auth(fx.owner))
          .send({ readerUserId: fx.readerA.userId, fineType: 'MANUAL_CHARGE', amount: 40, notes: 'test' })
          .expect(201)
      ).body.fineId;
    });

    it("refuses to let one reader pay another reader's fine (from that reader's wallet)", async () => {
      await api()
        .post(lib(fx.orgId, fx.lib1, `/fines/${readerAFineId}/pay`))
        .set(auth(fx.readerB))
        .send({})
        .expect(403);
    });

    it('refuses fine creation and waivers to readers and librarians', async () => {
      for (const user of [fx.readerB, fx.librarian]) {
        await api()
          .post(lib(fx.orgId, fx.lib1, '/fines'))
          .set(auth(user))
          .send({ readerUserId: fx.readerA.userId, fineType: 'MANUAL_CHARGE', amount: 1 })
          .expect(403);
        await api()
          .post(lib(fx.orgId, fx.lib1, `/fines/${readerAFineId}/waive`))
          .set(auth(user))
          .send({ reason: 'x' })
          .expect(403);
      }
    });

    it("never lists another reader's fines", async () => {
      const res = await api()
        .get(lib(fx.orgId, fx.lib1, '/fines'))
        .query({ readerUserId: fx.readerA.userId })
        .set(auth(fx.readerB))
        .expect(200);
      expect(res.body.items.some((f: any) => f.fineId === readerAFineId)).toBe(false);
    });

    it("keeps member wallets admin-only", async () => {
      for (const user of [fx.readerB, fx.librarian]) {
        await api().get(lib(fx.orgId, fx.lib1, `/wallets/${fx.readerA.userId}`)).set(auth(user)).expect(403);
        await api()
          .get(lib(fx.orgId, fx.lib1, `/wallets/${fx.readerA.userId}/transactions`))
          .set(auth(user))
          .expect(403);
      }
    });

    it('lets a reader pay their own fine', async () => {
      const res = await api()
        .post(lib(fx.orgId, fx.lib1, `/fines/${readerAFineId}/pay`))
        .set(auth(fx.readerA))
        .send({})
        .expect(200);
      expect(res.body.fine.status).toBe('PAID');
    });
  });

  describe('notifications', () => {
    it("can't read or mark another reader's notifications", async () => {
      const mine = await api().get(lib(fx.orgId, fx.lib1, '/notifications')).set(auth(fx.readerA)).expect(200);
      expect(mine.body.items.length).toBeGreaterThan(0);
      const theirs = mine.body.items[0].notificationId;

      const other = await api().get(lib(fx.orgId, fx.lib1, '/notifications')).set(auth(fx.readerB)).expect(200);
      expect(other.body.items.some((n: any) => n.notificationId === theirs)).toBe(false);

      await api()
        .post(lib(fx.orgId, fx.lib1, `/notifications/${theirs}/read`))
        .set(auth(fx.readerB))
        .expect((r) => expect([403, 404]).toContain(r.status));
    });
  });

  describe('floor plans', () => {
    let floorId: string;

    beforeAll(async () => {
      const floors = await api().get(lib(fx.orgId, fx.lib1, '/floors')).set(auth(fx.owner)).expect(200);
      floorId = (Array.isArray(floors.body) ? floors.body : floors.body.items)[0].floorId;
    });

    it('refuses drafts, editing and publishing to readers and librarians', async () => {
      for (const user of [fx.readerA, fx.librarian]) {
        await api().get(lib(fx.orgId, fx.lib1, `/floors/${floorId}/draft`)).set(auth(user)).expect(403);
        await api().put(lib(fx.orgId, fx.lib1, `/floors/${floorId}/draft/${FAKE_ID}`)).set(auth(user)).send({}).expect(403);
        await api().post(lib(fx.orgId, fx.lib1, `/floors/${floorId}/draft/${FAKE_ID}/publish`)).set(auth(user)).expect(403);
        await api().post(lib(fx.orgId, fx.lib1, '/floors')).set(auth(user)).send({}).expect(403);
        await api().delete(lib(fx.orgId, fx.lib1, `/floors/${floorId}`)).set(auth(user)).expect(403);
      }
    });

    it("can't reach library 1's floor through library 2's URL", async () => {
      await api().get(lib(fx.orgId, fx.lib2, `/floors/${floorId}`)).set(auth(fx.owner)).expect(404);
    });
  });

  describe('audit logs and background jobs', () => {
    it('are owner/admin only', async () => {
      for (const user of [fx.readerA, fx.librarian]) {
        await api().get(lib(fx.orgId, fx.lib1, '/audit-logs')).set(auth(user)).expect(403);
        for (const job of ['run-overdue-fines', 'run-hold-expiries', 'run-notification-deliveries']) {
          await api().post(lib(fx.orgId, fx.lib1, `/jobs/${job}`)).set(auth(user)).expect(403);
        }
      }
      await api().get(lib(fx.orgId, fx.lib1, '/audit-logs')).set(auth(fx.admin)).expect(200);
    });

    it("refuses another organization's owner", async () => {
      await api().get(lib(fx.orgId, fx.lib1, '/audit-logs')).set(auth(fx.otherOwner)).expect(403);
    });
  });

  describe('community', () => {
    const community = (path: string) => `/api/v1/organizations/${(fx as HttpFixture).orgId}/community${path}`;
    let privateCollectionId: string;

    beforeAll(async () => {
      privateCollectionId = (
        await api()
          .post(community('/collections'))
          .set(auth(fx.readerA))
          .send({ title: 'Secret shelf', visibility: 'PRIVATE' })
          .expect(201)
      ).body.collectionId;
    });

    it('refuses moderation, badge awards and policy changes to readers and librarians', async () => {
      for (const user of [fx.readerB, fx.librarian] as TestUser[]) {
        await api().put(community(`/reviews/${FAKE_ID}/moderate`)).set(auth(user)).send({ status: 'HIDDEN' }).expect(403);
        await api()
          .post(community('/badges/award'))
          .set(auth(user))
          .send({ userId: fx.readerB.userId, badgeCode: 'CURATOR' })
          .expect(403);
        await api().put(community('/policy')).query({ libraryId: fx.lib1 }).set(auth(user)).send({}).expect(403);
      }
    });

    it("hides and protects another reader's private collection", async () => {
      await api().get(community(`/collections/${privateCollectionId}`)).set(auth(fx.readerB)).expect(403);
      await api().get(community(`/deep-link/collection/${privateCollectionId}`)).set(auth(fx.readerB)).expect(403);
      await api().put(community(`/collections/${privateCollectionId}`)).set(auth(fx.readerB)).send({ title: 'mine now' }).expect(403);
      await api().delete(community(`/collections/${privateCollectionId}`)).set(auth(fx.readerB)).expect(403);
      await api().get(community(`/collections/${privateCollectionId}`)).set(auth(fx.readerA)).expect(200);
    });

    it("refuses another organization's users", async () => {
      await api().get(community('/collections')).set(auth(fx.otherOwner)).expect(403);
      await api().get(community(`/collections/${privateCollectionId}`)).set(auth(fx.otherOwner)).expect(403);
    });
  });
});
