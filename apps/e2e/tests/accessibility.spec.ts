import { readFileSync } from 'fs';
import type { AxeResults, RunOptions } from 'axe-core';
import { Page } from '@playwright/test';
import { addReader, call, libraryPath } from '../support/api';
import { availableCopy, expect, test } from '../support/fixtures';

const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WCAG: RunOptions = { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], resultTypes: ['violations'] };

/** What axe finds on the page as it is now, one line for each kind of problem. */
async function problems(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
  const { violations } = await page.evaluate<AxeResults, RunOptions>(
    (options) => (window as unknown as { axe: { run: (o: RunOptions) => Promise<AxeResults> } }).axe.run(options),
    WCAG,
  );
  return violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`);
}

/** Every screen in light and dark. All problems at once, so one run shows everything there is to fix. */
async function check(open: () => Promise<Page>, base: string, screens: string[]) {
  const found: Record<string, string[]> = {};
  const left = [...screens];
  const visit = async () => {
    const page = await open();
    // Colours halfway through a fade would count as poor contrast.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (let screen = left.shift(); screen !== undefined; screen = left.shift()) {
      await page.goto(`${base}${screen}`);
      await page.waitForLoadState('networkidle');
      for (const dark of [false, true]) {
        await page.evaluate((on) => document.body.classList.toggle('dark', on), dark);
        await page.waitForTimeout(100);
        const list = await problems(page);
        if (list.length > 0) found[`${screen} (${dark ? 'dark' : 'light'})`] = list;
      }
    }
  };
  // Three windows side by side
  await Promise.all([visit(), visit(), visit()]);
  expect(found).toEqual({});
}

const READER = [
  'home', 'catalog', 'map', 'my-loans', 'want-to-read', 'reading', 'reading?view=notes', 'reading?view=review', 'suggestions', 'suggestions?show=donations', 'events',
  'events?tab=shifts', 'community', 'community?tab=challenges', 'community?tab=readers', 'community?tab=blind-dates', 'family', 'card', 'lost-found', 'feedback',
];
const STAFF = [
  'today', 'catalog', 'inventory', 'copy-care', 'copy-care?tab=periodicals', 'copy-care?tab=reference', 'transfers', 'circulation', 'notices', 'members', 'analytics', 'settings',
];

test('a reader’s screens meet WCAG 2.1 AA', async ({ world, openAs }) => {
  test.setTimeout(90_000);
  const reader = await addReader(world, 'Accessible Ada');
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, { barcode: copy.barcode, readerUserId: reader.userId });
  await check(() => openAs(reader, 'home'), `/l/${world.libraryId}/`, [...READER, `catalog/${copy.bookId}`, '../../account', '../../libraries', '../../privacy']);
});

test('the staff’s screens meet WCAG 2.1 AA', async ({ world, openAs }) => {
  test.setTimeout(90_000);
  await check(() => openAs(world.owner, 'today'), `/l/${world.libraryId}/`, STAFF);
});

test('the sign-in page meets WCAG 2.1 AA', async ({ context }) => {
  await check(() => context.newPage(), '/', ['', 'forgot-password']);
});
