import { PASSWORD } from '../support/api';
import { expect, test } from '../support/fixtures';

test('signing in opens the library, and a wrong password does not', async ({ page, world }) => {
  await page.goto('/');
  const form = page.locator('form');
  await form.locator('input[type=email]').fill(world.owner.email);
  await form.locator('input[type=password]').fill('not-the-password');
  await form.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByText('Invalid email or password')).toBeVisible();
  await expect(form.locator('input[type=email]')).toHaveValue(world.owner.email); // no retyping

  await form.locator('input[type=password]').fill(PASSWORD);
  await form.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(new RegExp(`/l/${world.libraryId}/catalog$`));
  await expect(page.getByRole('heading', { name: 'Catalog & Search' })).toBeVisible();

  // The session cookie survives a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Catalog & Search' })).toBeVisible();
});
