import { addReader, call, libraryPath } from '../support/api';
import { makeOverdue } from '../support/db';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('a book is checked out, goes overdue, is fined and comes back', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Lena Late');
  const card = await call('GET', libraryPath(world, '/card/me'), reader.token);
  const copy = await availableCopy(world);
  const desk = await openAs(world.owner, 'circulation');

  await desk.getByRole('button', { name: 'Walk-in Checkout' }).click();
  const checkout = dialog(desk, 'Walk-in Book Checkout');
  await checkout.getByPlaceholder('Scan or enter copy barcode...').fill(copy.barcode);
  await checkout.getByRole('textbox', { name: "Borrower's library card" }).fill(card.cardNumber);
  await checkout.getByRole('button', { name: 'Look up' }).click();
  await expect(checkout.getByText(reader.name)).toBeVisible();
  await checkout.getByRole('button', { name: 'Complete Checkout' }).click();
  await expect(desk.getByText(`Book "${copy.bookTitle}" checked out!`)).toBeVisible();
  await expect(row(desk, copy.barcode)).toContainText('Active');

  await makeOverdue(world.orgId, copy.barcode, 3);
  await desk.reload();
  await expect(row(desk, copy.barcode)).toContainText('Overdue');

  // Three days late at the default 10 a day.
  await desk.getByRole('button', { name: 'Run Daily Overdue Sweep' }).click();
  await expect(desk.getByText('3 fine(s) generated (INR 30.00)')).toBeVisible();

  await row(desk, copy.barcode).getByRole('button', { name: 'Return' }).click();
  await dialog(desk, 'Physical Copy Return').getByRole('button', { name: 'Complete Return' }).click();
  await expect(desk.getByText('Book returned successfully. Status: AVAILABLE')).toBeVisible();
  await expect(row(desk, copy.barcode)).toHaveCount(0);

  // The fines stay owed after the book is back.
  await desk.getByRole('tab', { name: /Fines & Waivers/ }).click();
  const fines = row(desk, reader.name);
  await expect(fines).toHaveCount(3);
  await expect(fines.first()).toContainText(copy.barcode);
  await expect(fines.first()).toContainText('INR 10.00');
  await expect(fines.first()).toContainText('UNPAID');

  const account = await openAs(reader, 'my-loans');
  await expect(account.getByText('3 unpaid fine(s)')).toBeVisible();
  await expect(account.getByRole('heading', { name: 'Active Loans (0)' })).toBeVisible();
});
