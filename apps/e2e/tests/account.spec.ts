import { totpCode, totpStep } from '../../api/src/common/auth/totp';
import { addReader, PASSWORD } from '../support/api';
import { dialog, expect, test } from '../support/fixtures';

test('two-step sign-in is set up, asked for, and signs out other devices', async ({ page, world, openAs }) => {
  const reader = await addReader(world, 'Careful Reader');
  const mine = await openAs(reader, 'home');
  await page.goto('/');
  const signIn = async () => {
    await page.locator('input[type=email]').fill(reader.email);
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.locator('form').getByRole('button', { name: 'Sign In' }).click();
  };
  await signIn();
  await expect(page).toHaveURL(/\/home$/);

  await mine.goto('/account');
  await expect(mine.getByText('This device')).toBeVisible();
  await expect(mine.getByRole('button', { name: /^Sign out Chrome/ })).toBeVisible();
  await mine.getByRole('button', { name: 'Set up' }).click();
  const setup = dialog(mine, 'Set up two-step sign-in');
  await setup.getByLabel('Your password').fill(PASSWORD);
  await setup.getByRole('button', { name: 'Continue' }).click();
  await setup.getByText("Can't scan it?").click();
  const secret = (await setup.locator('code').innerText()).replace(/\s/g, '');
  await setup.getByLabel(/6-digit code/).fill(totpCode(secret, totpStep()));
  await setup.getByRole('button', { name: 'Turn on' }).click();
  const recovery = await setup.getByLabel('Recovery codes').getByRole('listitem').first().innerText();
  await setup.getByLabel("I've saved my recovery codes").check();
  await setup.getByRole('button', { name: 'Done' }).click();
  await expect(mine.getByText('10 recovery codes are left')).toBeVisible();

  // The other device finds out on its next click, and now needs a code.
  await page.getByRole('link', { name: 'Catalog & Search' }).click();
  await expect(page.locator('input[type=password]')).toBeVisible();
  await signIn();
  await page.getByLabel('Code from your authenticator app').fill('000000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText("That code isn't right")).toBeVisible();
  await page.getByLabel('Code from your authenticator app').fill(recovery);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Catalog & Search' })).toBeVisible();
});

test('a reader downloads their data and deletes their account', async ({ page, world, openAs }) => {
  const reader = await addReader(world, 'Leaving Reader');
  const mine = await openAs(reader, 'home');
  await mine.goto('/account');
  const [file] = await Promise.all([mine.waitForEvent('download'), mine.getByRole('button', { name: 'Download JSON' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^my-library-data-.*\.json$/);

  await mine.getByRole('button', { name: 'Delete account' }).click();
  const confirm = dialog(mine, 'Delete my account');
  await confirm.getByLabel('Your password').fill(PASSWORD);
  await confirm.getByRole('button', { name: 'Delete my account' }).click();
  await expect(mine.locator('input[type=email]')).toBeVisible();

  await page.goto('/privacy'); // open to anyone
  await expect(page.getByRole('heading', { name: 'What we keep about you' })).toBeVisible();
  await page.goto('/');
  await page.locator('input[type=email]').fill(reader.email);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByText('Invalid email or password')).toBeVisible();
});
