/**
 * Error monitoring over HTTP: 5xx errors on the API and crashes reported by
 * the web app are grouped per organization; only that organization's owners
 * and admins can see them; resolved errors reopen when they come back.
 */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';
import { ErrorEventsService } from '../src/modules/error-events/error-events.service';

describe('Error monitoring over HTTP', () => {
  let fx: HttpFixture;
  let events: ErrorEventsService;
  const marker = `crash-${Date.now()}`;
  const errorsPath = () => `/api/v1/organizations/${fx.orgId}/errors`;

  beforeAll(async () => {
    fx = await createHttpFixture('errmon');
    events = fx.app.get(ErrorEventsService);
    events.burstWindowMs = 60_000; // batching is exercised explicitly with flush()
  }, 180000);

  afterAll(async () => {
    if (!fx) return;
    await events.flush();
    // Reports tied to no organization aren't removed with the test orgs.
    await fx.app.get(DataSource).query(`DELETE FROM "error_events" WHERE "message" LIKE $1`, [`%${marker}%`]);
    await fx.teardown();
  });

  const list = async (status = 'open') =>
    (await fx.api().get(errorsPath()).query({ status }).set(fx.auth(fx.owner)).expect(200)).body.items as any[];

  it('records a 5xx with its route pattern and groups repeats, batching a burst into one extra write', async () => {
    for (let i = 0; i < 3; i++) {
      await fx.api().post(`${errorsPath()}/test`).set(fx.auth(fx.admin)).expect(500);
    }
    await events.flush();

    const items = (await list()).filter((e) => e.message === 'Test error from the admin page');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      source: 'API',
      name: 'Error',
      count: 3,
      route: 'POST /api/v1/organizations/:orgId/errors/test',
      resolvedAt: null,
    });

    const detail = (await fx.api().get(`${errorsPath()}/${items[0].errorId}`).set(fx.auth(fx.owner)).expect(200)).body;
    expect(detail.statusCode).toBe(500);
    expect(detail.stack).toContain('testError');
  });

  it('does not record 4xx responses', async () => {
    const before = await list('all');
    await fx.api().get(`${errorsPath()}/not-a-uuid`).set(fx.auth(fx.owner)).expect(400);
    await events.flush();
    expect(await list('all')).toHaveLength(before.length);
  });

  it('only shows errors to owners and admins of the organization', async () => {
    await fx.api().get(errorsPath()).set(fx.auth(fx.librarian)).expect(403);
    await fx.api().get(errorsPath()).set(fx.auth(fx.readerA)).expect(403);
    await fx.api().get(errorsPath()).set(fx.auth(fx.otherOwner)).expect(403);
    await fx.api().get(errorsPath()).expect(401);
  });

  it('reopens a resolved error when it happens again', async () => {
    const [test] = (await list()).filter((e) => e.message === 'Test error from the admin page');
    const resolved = (
      await fx.api().post(`${errorsPath()}/${test.errorId}/resolve`).set(fx.auth(fx.owner)).expect(200)
    ).body;
    expect(resolved.resolvedAt).toBeTruthy();
    expect(resolved.resolvedByUserId).toBe(fx.owner.userId);
    expect((await list()).some((e) => e.errorId === test.errorId)).toBe(false);

    await fx.api().post(`${errorsPath()}/test`).set(fx.auth(fx.owner)).expect(500);
    await events.flush();
    const [again] = (await list()).filter((e) => e.errorId === test.errorId);
    expect(again).toMatchObject({ resolvedAt: null, count: 4 });
  });

  it('records web crashes from members, scrubbed, and never on an organization the reporter is not in', async () => {
    const report = {
      kind: 'error',
      name: 'TypeError',
      message: `${marker}: cannot read title for reader asha@example.com`,
      stack: `TypeError: x\n    at BookCard (https://lib.example/assets/index-Ab12Cd34.js:1:200)`,
      path: `/l/${fx.lib1}/catalog/${fx.lib1}?q=secret`,
      organizationId: fx.orgId,
      libraryId: fx.lib1,
    };
    await fx.api().post('/api/v1/client-errors').set(fx.auth(fx.readerA)).send(report).expect(204);
    // Someone outside the organization naming it: recorded, but not on this organization's page.
    await fx.api()
      .post('/api/v1/client-errors')
      .set(fx.auth(fx.otherOwner))
      .send({ ...report, message: `${marker}: outsider` })
      .expect(204);
    await events.flush();

    const web = (await list()).filter((e) => e.source === 'WEB');
    expect(web).toHaveLength(1);
    expect(web[0].message).toBe(`${marker}: cannot read title for reader [email]`);
    expect(web[0].route).toBe('/l/:id/catalog/:id');
    expect(web[0].libraryId).toBe(fx.lib1);
  });

  it('rejects malformed and oversized reports, and needs a signed-in user', async () => {
    await fx.api().post('/api/v1/client-errors').send({ kind: 'error', message: 'x' }).expect(401);
    await fx.api().post('/api/v1/client-errors').set(fx.auth(fx.readerA)).send({ kind: 'nope', message: 'x' }).expect(400);
    await fx.api()
      .post('/api/v1/client-errors')
      .set(fx.auth(fx.readerA))
      .send({ kind: 'error', message: 'x', stack: 'y'.repeat(9000) })
      .expect(413);
  });
});
