/** The daily email to owners and admins about new errors. */
import { DataSource } from 'typeorm';
import { createHttpFixture, HttpFixture, TestUser } from './helpers/http-fixture';
import { EmailMessage, EmailServerUnavailableError, EmailService } from '../src/modules/email/email.service';
import { ErrorEventsService } from '../src/modules/error-events/error-events.service';
import { ErrorSummaryService } from '../src/modules/error-events/error-summary.service';

/** Noon in India, where the test libraries are, this many days from now */
const noon = (days = 0) => {
  const day = new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  return new Date(`${day}T06:30:00Z`);
};

describe('Daily error summary', () => {
  let fx: HttpFixture;
  let control: DataSource;
  let events: ErrorEventsService;
  let sent: EmailMessage[];
  let refuse: (address: string) => Error | undefined;
  let configured: boolean;

  const run = (now = noon()) => fx.app.get(ErrorSummaryService).sendAll(now, [fx.orgId, fx.otherOrgId]);
  const happen = async (message: string, organizationId = fx.orgId) => {
    events.record({ source: 'API', name: 'TypeError', message, stack: `TypeError\n at ${message} (x.js:1:1)`, route: 'GET /books', organizationId });
    await events.flush();
  };
  const to = () => sent.map((m) => m.to[0]).sort();
  const prefer = (user: TestUser, errorSummary: boolean) =>
    fx.api().put('/api/v1/account/preferences').set(fx.auth(user)).send({ errorSummary }).expect(200);

  beforeAll(async () => {
    fx = await createHttpFixture('errsum');
    control = fx.app.get(DataSource);
    events = fx.app.get(ErrorEventsService);
  }, 60_000);
  afterAll(() => fx?.teardown());

  beforeEach(async () => {
    sent = [];
    refuse = () => undefined;
    configured = true;
    await control.query(`DELETE FROM "error_events" WHERE "organization_id" = ANY($1::uuid[])`, [[fx.orgId, fx.otherOrgId]]);
    await control.query(`UPDATE "organizations" SET "error_summary_on" = NULL WHERE "organization_id" = ANY($1::uuid[])`, [[fx.orgId, fx.otherOrgId]]);
    const email = fx.app.get(EmailService, { strict: false });
    jest.spyOn(email, 'configured', 'get').mockImplementation(() => configured);
    jest.spyOn(email, 'send').mockImplementation(async (m) => {
      const problem = refuse(m.to[0]);
      if (problem) throw problem;
      sent.push(m);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('goes to owners and admins, each on their own, with the errors of their organization only', async () => {
    expect(await run()).toBe(0);
    await happen('alpha broke');
    await happen('alpha broke');
    await happen('beta broke');
    await happen('elsewhere broke', fx.otherOrgId);
    expect(await run()).toBe(2);
    expect(to()).toEqual([fx.admin.email, fx.otherOwner.email, fx.owner.email].sort());

    const mine = sent.find((m) => m.to[0] === fx.owner.email)!;
    expect(mine.subject).toMatch(/^2 new errors in Org /);
    expect(mine.text).toContain('- Server: TypeError: alpha broke\n  GET /books, 2 times, last on ');
    expect(mine.text).toContain('/organization');
    expect(mine.text).not.toContain('elsewhere');
    expect(mine.text).not.toContain(fx.admin.email);
  });

  it('is sent once a day, and tells of an error again only when it came back after being resolved', async () => {
    await happen('first');
    expect(await run()).toBe(1);
    await happen('second');
    expect(await run()).toBe(0); // the same day
    expect(await run(noon(1))).toBe(1);
    expect(sent[2]).toMatchObject({ subject: expect.stringMatching(/^1 new error in/), text: expect.stringContaining('1 older error is still open') });

    await happen('first'); // still open: not news
    expect(await run(noon(2))).toBe(0);
    await control.query(`UPDATE "error_events" SET "resolved_at" = NOW() WHERE "message" = 'first' AND "organization_id" = $1`, [fx.orgId]);
    expect(await run(noon(2))).toBe(0);
    await happen('first');
    expect(await run(noon(2))).toBe(1);
  });

  it('waits for a decent hour, and for email to be set up', async () => {
    await happen('at night');
    expect(await run(new Date(noon().getTime() - 9 * 3_600_000))).toBe(0);
    configured = false;
    expect(await run()).toBe(0);
    configured = true;
    expect(await run()).toBe(1);
  });

  it('is tried again when the mail server is down, but never sent to someone twice', async () => {
    await happen('mail trouble');
    refuse = () => new EmailServerUnavailableError('connect ECONNREFUSED');
    expect(await run()).toBe(0);
    refuse = (address) => (address === fx.admin.email ? new Error('550 no such mailbox') : undefined);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(to()).toEqual([fx.owner.email]);
  });

  it('goes out once when two servers start it together', async () => {
    await happen('twice');
    expect((await Promise.all([run(), run()])).sort()).toEqual([0, 1]);
    expect(sent).toHaveLength(2); // the owner and the admin
  });

  it('leaves out whoever turned it off, who is not sent old errors later', async () => {
    await prefer(fx.owner, false);
    await prefer(fx.admin, false);
    await happen('unwanted');
    expect(await run()).toBe(0);
    await prefer(fx.owner, true);
    expect(await run()).toBe(0);
    await happen('wanted');
    expect(await run()).toBe(1);
    expect(to()).toEqual([fx.owner.email]);
    expect(sent[0].text).not.toContain('unwanted');
    await prefer(fx.admin, true);
  });

  it('lists the most frequent errors and counts the rest', async () => {
    for (let i = 0; i < 23; i++) await happen(`broken ${String.fromCharCode(97 + i)}`);
    await run();
    expect(sent[0].subject).toMatch(/^23 new errors/);
    expect(sent[0].text.match(/^- Server/gm)).toHaveLength(20);
    expect(sent[0].text).toContain('And 3 more.');
  });
});
