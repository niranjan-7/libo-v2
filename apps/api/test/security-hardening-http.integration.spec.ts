/**
 * HTTP tests for session hardening: CSRF protection on cookie sessions,
 * rate limits on login / registration / invitation acceptance, and security headers.
 */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture } from './helpers/http-fixture';

describe('Security hardening over HTTP', () => {
  let fx: HttpFixture;
  let api: HttpFixture['api'];
  const run = `${Date.now()}`.slice(-9);
  const floodDomain = `flood${run}.access-test.local`;

  beforeAll(async () => {
    fx = await createHttpFixture('hardening');
    api = fx.api;
  }, 180000);

  afterAll(async () => {
    if (!fx) return;
    await fx.app
      .get(DataSource)
      .query(`DELETE FROM "users" WHERE "email" LIKE $1`, [`%@${floodDomain}`])
      .catch(() => undefined);
    await fx.teardown();
  });

  async function loginCookie(email: string): Promise<string> {
    const res = await api().post('/api/v1/auth/login').send({ email, password: 'Password123!' }).expect(200);
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] || []);
    const session = setCookie.find((c) => c.startsWith('auth_token='));
    expect(session).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    return session!.split(';')[0];
  }

  describe('CSRF protection for cookie sessions', () => {
    let cookie: string;
    const collections = () => `/api/v1/organizations/${fx.orgId}/community/collections`;

    beforeAll(async () => {
      cookie = await loginCookie(fx.readerA.email);
    });

    it('allows reads with just the cookie', async () => {
      await api().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    });

    it('refuses a cookie-authenticated write without X-Requested-With', async () => {
      await api().post(collections()).set('Cookie', cookie).send({ title: 'csrf attempt' }).expect(403);
    });

    it('accepts the same write when the header is present', async () => {
      await api()
        .post(collections())
        .set('Cookie', cookie)
        .set('X-Requested-With', 'libo-web')
        .send({ title: 'from the app' })
        .expect(201);
    });

    it('does not require the header for Bearer-token clients', async () => {
      await api().post(collections()).set(fx.auth(fx.readerA)).send({ title: 'api client' }).expect(201);
    });
  });

  describe('rate limits', () => {
    it('locks out password guessing on one account after 10 attempts', async () => {
      const target = fx.readerB.email;
      for (let i = 0; i < 10; i++) {
        await api().post('/api/v1/auth/login').send({ email: target, password: `wrong-${i}` }).expect(401);
      }
      await api().post('/api/v1/auth/login').send({ email: target, password: 'wrong-again' }).expect(429);
      // Even the right password is refused until the window passes
      await api().post('/api/v1/auth/login').send({ email: target, password: 'Password123!' }).expect(429);
    });

    it('does not lock out other accounts behind the same IP', async () => {
      await api().post('/api/v1/auth/login').send({ email: fx.readerA.email, password: 'Password123!' }).expect(200);
    });

    it('caps registrations per IP', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const res = await api()
          .post('/api/v1/auth/register')
          .send({ email: `u${i}@${floodDomain}`, password: 'Password123!', displayName: `Flood ${i}` });
        statuses.push(res.status);
        if (res.status === 429) break;
      }
      expect(statuses.every((s) => s === 201 || s === 429)).toBe(true);
      expect(statuses[statuses.length - 1]).toBe(429);
    }, 60000);

    it('slows invitation token guessing', async () => {
      const guesser = fx.otherOwner;
      for (let i = 0; i < 10; i++) {
        await api()
          .post('/api/v1/invitations/accept')
          .set(fx.auth(guesser))
          .send({ token: `guess-${i}` })
          .expect(404);
      }
      await api().post('/api/v1/invitations/accept').set(fx.auth(guesser)).send({ token: 'guess-x' }).expect(429);
    });
  });

  describe('security headers', () => {
    it('sends helmet headers on API responses', async () => {
      const res = await api().get('/api/v1/health').expect((r) => expect([200, 503]).toContain(r.status));
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toBeDefined();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
