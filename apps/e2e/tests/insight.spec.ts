import { addReader, call, libraryPath } from '../support/api';
import { availableCopy, dialog, expect, test } from '../support/fixtures';

const DESK_OPTIONS = { receipts: 'NEVER', paper: 'THERMAL_80', showLogo: true, footer: '', tour: true };

test('a new reader is shown around once, and picks a dark screen on every device', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Nia New');
  await call('PUT', '/account/preferences', reader.token, { toursDone: [] });

  const page = await openAs(reader, 'home');
  const tour = page.getByRole('dialog', { name: /quick look around/ });
  await expect(tour.getByRole('heading', { name: 'Find a book' })).toBeVisible();
  await tour.getByRole('button', { name: 'Next' }).click();
  await tour.getByRole('button', { name: 'Skip' }).click();
  await expect(tour).toHaveCount(0);

  const saved = page.waitForResponse((r) => r.url().endsWith('/account/preferences') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Toggle light/dark theme' }).click();
  await saved;

  const phone = await openAs(reader, 'home');
  await expect(phone.locator('body')).toHaveClass(/dark/);
  await expect(phone.getByRole('dialog')).toHaveCount(0);

  // Asked for again under My Account
  await phone.goto('/account');
  await phone.getByRole('button', { name: 'Show me around again' }).click();
  await phone.goto(`/l/${world.libraryId}/home`);
  await expect(phone.getByRole('dialog', { name: /quick look around/ })).toBeVisible();
});

test('staff lend with a shortcut, print a receipt, and see it in the trends', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Rosa Receipt');
  const card = await call('GET', libraryPath(world, '/card/me'), reader.token);
  const copy = await availableCopy(world);

  const settings = await openAs(world.owner, 'settings');
  const options = settings.getByRole('region', { name: 'Receipts and welcome tour' });
  await options.getByLabel('Print a receipt').selectOption('Ask each time');
  await options.getByLabel('Text at the bottom').fill('Happy reading');
  await options.getByRole('button', { name: 'Save receipts and tour' }).click();
  await expect(settings.getByText('Saved.')).toBeVisible();

  const desk = await openAs(world.owner, 'members');
  await desk.evaluate(() => Object.assign(window, { print: () => Object.assign(window, { printed: document.body.className }) }));
  await expect(desk.getByRole('button', { name: 'Toggle light/dark theme' })).toBeVisible();
  await desk.keyboard.press('?');
  await expect(dialog(desk, 'Keyboard shortcuts')).toBeVisible();
  await desk.keyboard.press('Escape');
  await desk.keyboard.press('F2');
  const checkout = dialog(desk, 'Walk-in Book Checkout');
  await checkout.getByPlaceholder('Scan or enter copy barcode...').fill(copy.barcode);
  await checkout.getByRole('textbox', { name: "Borrower's library card" }).fill(card.cardNumber);
  await checkout.getByRole('button', { name: 'Look up' }).click();
  await checkout.getByRole('button', { name: 'Complete Checkout' }).click();

  await dialog(desk, 'Print a receipt?').getByRole('button', { name: 'Print' }).click();
  expect(await desk.evaluate(() => (window as unknown as { printed: string }).printed)).toContain('printing-receipt');
  const receipt = desk.getByTestId('receipt');
  await expect(receipt).toContainText(copy.bookTitle);
  await expect(receipt).toContainText('Happy reading');
  await expect(receipt).not.toContainText(card.cardNumber);

  await desk.keyboard.press('F3');
  await expect(dialog(desk, 'Physical Copy Return')).toBeVisible();
  await call('PUT', libraryPath(world, '/desk-options'), world.owner.token, DESK_OPTIONS);

  await desk.goto(`/l/${world.libraryId}/analytics`);
  await expect(desk.getByRole('region', { name: 'Trends' }).getByRole('heading', { name: 'Loans per month' })).toBeVisible();
});

test('a dialog keeps the keyboard inside and gives focus back', async ({ world, openAs }) => {
  const page = await openAs(world.owner, 'circulation');
  const open = page.getByRole('button', { name: 'Walk-in Checkout' });
  await open.focus();
  await page.keyboard.press('Enter');
  const checkout = dialog(page, 'Walk-in Book Checkout');
  await expect(checkout).toBeVisible();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    expect(await checkout.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(checkout).toHaveCount(0);
  await expect(open).toBeFocused();
});
