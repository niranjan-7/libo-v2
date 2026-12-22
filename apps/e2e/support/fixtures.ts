import { Browser, expect, Locator, Page, test as base } from '@playwright/test';
import { call, CopyRow, libraryPath, TestUser, World } from './api';
import { WEB_ORIGIN } from './env';

interface Fixtures {
  world: World;
  /** Opens a separate browser session already signed in as someone. */
  openAs: (user: TestUser, section: string) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  world: async ({}, use) => {
    await use(JSON.parse(process.env.E2E_WORLD!) as World);
  },
  openAs: async ({ browser, world }, use) => {
    const opened: Awaited<ReturnType<Browser['newContext']>>[] = [];
    await use(async (user, section) => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN });
      opened.push(context);
      // Only the sign-in test goes through the form: sign-ins are rate limited per account.
      await context.addCookies([{ name: 'auth_token', value: user.token, url: WEB_ORIGIN, httpOnly: true }]);
      const page = await context.newPage();
      await page.goto(`/l/${world.libraryId}/${section}`);
      return page;
    });
    await Promise.all(opened.map((context) => context.close()));
  },
});

export { expect };

/** A copy that is on the shelf now and can be lent, so a retried test never trips over the last attempt's book. */
export async function availableCopy(world: World): Promise<CopyRow> {
  const { items } = await call(
    'GET',
    libraryPath(world, '/inventory?status=AVAILABLE'),
    world.owner.token,
  );
  const copy = items?.find((c: { referenceOnly?: boolean }) => !c.referenceOnly);
  if (!copy) throw new Error('No copy to lend is available in the test library');
  return copy;
}

export const dialog = (page: Page, title: string): Locator =>
  page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: title }) });

export const row = (page: Page, text: string): Locator => page.getByRole('row').filter({ hasText: text });
