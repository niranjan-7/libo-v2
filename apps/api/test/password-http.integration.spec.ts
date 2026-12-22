/** Changing a password, and replacing a forgotten one through an emailed link. */
import { execFile } from 'child_process';
import * as path from 'path';
import { promisify } from 'util';
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { totpCode, totpStep } from '../src/common/auth/totp';
import { EmailMessage, EmailServerUnavailableError, EmailService } from '../src/modules/email/email.service';
import { PasswordService } from '../src/modules/auth/password.service';

const PASSWORD = 'Password123!';
const NEW = 'a-brand-new-one';

describe('Passwords over HTTP', () => {
  let fx: HttpFixture;
  let control: DataSource;
  let sent: EmailMessage[];
  let work: Promise<void>[];
  let configured: jest.SpyInstance;
  let send: jest.SpyInstance;

  const post = (path: string, body: object, token?: string) => {
    const req = fx.api().post(`/api/v1/auth${path}`);
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
  };
  const me = (token: string) => fx.api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
  const logIn = (user: TestUser, password = PASSWORD) => post('/login', { email: user.email, password });
  /** Asks for a link and waits for what the API does after it has answered. */
  const forgot = async (email: string) => {
    const response = await post('/password/forgot', { email }).expect(200);
    await Promise.all(work);
    return response;
  };
  const tokenIn = (message: EmailMessage) => message.text.match(/#([\w-]+)/)![1];
  const newToken = async (user: TestUser) => {
    await forgot(user.email);
    return tokenIn(sent[sent.length - 1]);
  };
  const turnOnTwoFactor = async (user: TestUser) => {
    const { body } = await post('/two-factor/setup', { password: PASSWORD }, user.token).expect(200);
    const { body: codes } = await post('/two-factor/enable', { code: totpCode(body.secret, totpStep()) }, user.token).expect(200);
    return codes.recoveryCodes as string[];
  };

  beforeAll(async () => {
    fx = await createHttpFixture('password');
    control = fx.app.get(DataSource);
  }, 60_000);
  afterAll(() => fx?.teardown());

  beforeEach(() => {
    sent = [];
    work = [];
    const email = fx.app.get(EmailService, { strict: false });
    configured = jest.spyOn(email, 'configured', 'get').mockReturnValue(true);
    send = jest.spyOn(email, 'send').mockImplementation(async (m) => void sent.push(m));
    const passwords = fx.app.get(PasswordService, { strict: false });
    const sendLink = passwords.sendLink.bind(passwords);
    jest.spyOn(passwords, 'sendLink').mockImplementation((address) => {
      const done = sendLink(address);
      work.push(done);
      return done;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  describe('changing it', () => {
    it('takes the current password, and signs out the other devices only', async () => {
      const user = await fx.register('changing');
      const elsewhere = (await logIn(user).expect(200)).body.token;
      const link = await newToken(user);
      const change = (body: object, token?: string) => post('/password/change', body, token);
      await change({ password: PASSWORD, newPassword: NEW }).expect(401);
      await change({ password: 'wrong', newPassword: NEW }, user.token).expect(403);
      await change({ password: PASSWORD, newPassword: 'short' }, user.token).expect(400);
      await me(elsewhere).expect(200);

      await change({ password: PASSWORD, newPassword: NEW }, user.token).expect(204);
      await me(user.token).expect(200);
      await me(elsewhere).expect(401);
      await logIn(user).expect(401);
      await logIn(user, NEW).expect(200);
      // A link from before can't undo it.
      await post('/password/reset', { token: link, password: PASSWORD }).expect(400);
    });

    it('takes a code as well with two-step sign-in on', async () => {
      const user = await fx.register('changing2');
      const [code] = await turnOnTwoFactor(user);
      const change = (body: object) => post('/password/change', { password: PASSWORD, newPassword: NEW, ...body }, user.token);
      await change({}).expect(403);
      await change({ code: '000000' }).expect(403);
      expect((await logIn(user).expect(200)).body.challenge).toBeDefined();
      await change({ code }).expect(204);
      expect((await logIn(user, NEW).expect(200)).body.challenge).toBeDefined();
    });
  });

  describe('a forgotten one', () => {
    it('is replaced through a link that works once, and signs out every device', async () => {
      const user = await fx.register('forgetful');
      const { body } = await forgot(` ${user.email.toUpperCase()} `);
      expect(body).toEqual({ emailAvailable: true });
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toEqual([user.email]);
      const origin = process.env.CORS_ORIGIN || 'http://localhost:5173';
      const token = tokenIn(sent[0]);
      expect(sent[0].text).toContain(`${new URL(origin).origin}/reset-password#${token}\n`);

      const stored = await control.query(`SELECT * FROM "password_resets" WHERE "user_id" = $1`, [user.userId]);
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored)).not.toContain(token);
      const minutes = (new Date(stored[0].expires_at).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(58);
      expect(minutes).toBeLessThanOrEqual(60.1);

      await post('/password/reset', { token: 'made-up', password: NEW }).expect(400);
      await post('/password/reset', { token, password: 'short' }).expect(400); // doesn't use it up
      // Twice at once: only one can win.
      const both = await Promise.all([1, 2].map(() => post('/password/reset', { token, password: NEW })));
      expect(both.map((r) => r.status).sort()).toEqual([204, 400]);
      expect(both.every((r) => !r.headers['set-cookie'])).toBe(true);
      const again = await post('/password/reset', { token, password: 'another-one' }).expect(400);
      expect(again.body.message).toContain('already used');

      await me(user.token).expect(401);
      await logIn(user).expect(401);
      await logIn(user, NEW).expect(200);
    });

    it('stays as it is when the link has expired or the account is suspended', async () => {
      const user = await fx.register('late');
      const token = await newToken(user);
      await control.query(`UPDATE "password_resets" SET "expires_at" = NOW() WHERE "user_id" = $1`, [user.userId]);
      await post('/password/reset', { token, password: NEW }).expect(400);
      const fresh = await newToken(user);
      await control.query(`UPDATE "users" SET "status" = 'SUSPENDED' WHERE "user_id" = $1`, [user.userId]);
      await post('/password/reset', { token: fresh, password: NEW }).expect(400);
      await forgot(user.email);
      expect(sent).toHaveLength(2);
      await control.query(`UPDATE "users" SET "status" = 'ACTIVE' WHERE "user_id" = $1`, [user.userId]);
      await logIn(user).expect(200);
    });

    it('leaves two-step sign-in on, and its codes needed', async () => {
      const user = await fx.register('twostepreset');
      const [code] = await turnOnTwoFactor(user);
      const reset = await post('/password/reset', { token: await newToken(user), password: NEW }).expect(204);
      expect(reset.body).toEqual({});
      const { body } = await logIn(user, NEW).expect(200);
      expect(Object.keys(body)).toEqual(['challenge']);
      await post('/login/code', { challenge: body.challenge, code: '000000' }).expect(403);
      await post('/login/code', { challenge: body.challenge, code }).expect(200);
    });

    it("answers the same for an address nobody has, and never contains the link", async () => {
      const user = await fx.register('known');
      const known = await forgot(user.email);
      const unknown = await forgot('nobody@access-test.local');
      expect(unknown.text).toBe(known.text);
      expect(sent).toHaveLength(1);
      expect(known.text).not.toContain(tokenIn(sent[0]));
      await post('/password/forgot', { email: 'not an address' }).expect(400);
    });

    it('says so when the server has no email, and makes no link', async () => {
      const user = await fx.register('noemail');
      configured.mockReturnValue(false);
      for (const email of [user.email, 'nobody@access-test.local']) {
        expect((await forgot(email)).body).toEqual({ emailAvailable: false });
      }
      expect(await control.query(`SELECT 1 FROM "password_resets" WHERE "user_id" = $1`, [user.userId])).toEqual([]);
    });

    it('sends one mailbox at most three working links, not counting those that failed to go out', async () => {
      const user = await fx.register('flooded');
      send.mockRejectedValueOnce(new EmailServerUnavailableError('connect ECONNREFUSED'));
      for (let i = 0; i < 5; i++) await forgot(user.email);
      expect(sent).toHaveLength(3);
      // Using one ends them all.
      await post('/password/reset', { token: tokenIn(sent[0]), password: NEW }).expect(204);
      await post('/password/reset', { token: tokenIn(sent[2]), password: PASSWORD }).expect(400);
    });

    it('goes with a deleted account', async () => {
      const user = await fx.register('deleted');
      await forgot(user.email);
      await fx.api().post('/api/v1/account/delete').set(fx.auth(user)).send({ password: PASSWORD }).expect(204);
      expect(await control.query(`SELECT 1 FROM "password_resets" WHERE "user_id" = $1`, [user.userId])).toEqual([]);
    });

    it("can be replaced by the server's operator without email", async () => {
      const user = await fx.register('operator');
      const [code] = await turnOnTwoFactor(user);
      const command = (email: string) =>
        promisify(execFile)(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/database/cli/reset-password.ts', email], {
          cwd: path.resolve(__dirname, '..'),
          env: { ...process.env, CORS_ORIGIN: 'https://library.example' },
        });
      await expect(command('nobody@access-test.local')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('No active account') });
      const { stdout } = await command(user.email.toUpperCase());
      const token = stdout.match(/https:\/\/library\.example\/reset-password#([\w-]+)\n/)![1];
      await me(user.token).expect(200); // nothing changes until the link is used
      await post('/password/reset', { token, password: NEW }).expect(204);
      await post('/password/reset', { token, password: NEW }).expect(400);
      await me(user.token).expect(401);
      const { body } = await logIn(user, NEW).expect(200);
      await post('/login/code', { challenge: body.challenge, code }).expect(200);
    });

    // Last: it uses up this address's requests.
    it('is rate limited, for asking and for trying links', async () => {
      const statuses = async (path: string, body: object) => {
        const seen: number[] = [];
        for (let i = 0; i < 21; i++) seen.push((await post(path, body)).status);
        return seen;
      };
      expect((await statuses('/password/forgot', { email: 'nobody@access-test.local' })).pop()).toBe(429);
      expect((await statuses('/password/reset', { token: 'guess', password: NEW })).pop()).toBe(429);
      await Promise.all(work);
    });
  });
});
