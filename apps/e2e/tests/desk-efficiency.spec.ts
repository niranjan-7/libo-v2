import { addReader, call, libraryPath } from '../support/api';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('staff undo a checkout, and find the reader and the copy with Ctrl+K', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Undo Reader');
  const copy = await availableCopy(world);
  const page = await openAs(world.owner, 'circulation');

  // Straight to the reader's card at the desk
  await expect(page.getByRole('button', { name: 'Find a member, book or copy' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const box = page.getByRole('combobox', { name: 'Find a member, book or copy' });
  await box.fill(reader.email);
  await expect(page.getByRole('option', { name: /Undo Reader/ })).toBeVisible();
  await box.press('Enter');
  await expect(box).toBeHidden();
  await page.getByRole('button', { name: 'Check out to Undo' }).click();
  const checkout = dialog(page, 'Walk-in Book Checkout');
  await checkout.getByPlaceholder('Scan or enter copy barcode...').fill(copy.barcode);
  await checkout.getByRole('button', { name: 'Complete Checkout' }).click();
  await expect(page.getByText(`Book "${copy.bookTitle}" checked out!`)).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText(`Checkout of "${copy.bookTitle}" undone.`)).toBeVisible();

  // Like a scanner: the code and Enter, without waiting for results
  await page.keyboard.press('Control+k');
  await box.fill(copy.barcode);
  await box.press('Enter');
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(row(page, copy.barcode)).toContainText(/available/i);

  // And a batch change on what was found
  await page.getByLabel(`Select ${copy.barcode}`, { exact: true }).check();
  await page.getByRole('button', { name: 'Change copies (1)' }).click();
  const batch = dialog(page, 'Change 1 copy');
  // Covers the whole window, not just the page behind it
  expect(await batch.boundingBox()).toMatchObject({ x: 0, y: 0, ...page.viewportSize() });
  await batch.getByLabel('What to change').selectOption({ label: 'Mark as lost' });
  await batch.getByRole('button', { name: 'Change 1 copy' }).click();
  await expect(page.getByText('1 copy updated.')).toBeVisible();
  await expect(row(page, copy.barcode)).toContainText(/lost/i);
  await call('POST', libraryPath(world, '/inventory/batch'), world.owner.token, {
    copyIds: [copy.copyId],
    status: 'AVAILABLE',
  });
});

test('an owner waives several fines at once and takes it back', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Fined Reader');
  for (const amount of [10, 15]) {
    await call('POST', libraryPath(world, '/fines'), world.owner.token, {
      readerUserId: reader.userId,
      fineType: 'DAMAGE_FEE',
      amount,
    });
  }
  const page = await openAs(world.owner, 'circulation');
  await page.getByText(/^Fines/).first().click();
  const fines = row(page, reader.name);
  await expect(fines).toHaveCount(2);
  for (const fine of await fines.all()) await fine.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Waive 2 selected' }).click();
  const waive = dialog(page, 'Waive 2 Fines');
  await waive.getByRole('textbox').fill('Flood week');
  await waive.getByRole('button', { name: /waive/i }).click();
  await expect(page.getByText('2 fines waived and recorded in system audit logs')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Waivers undone. The fines are owed again.')).toBeVisible();
  await expect(fines.first()).toContainText(/unpaid/i);
});
