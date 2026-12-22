import { addReader } from '../support/api';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('a reader places a hold, staff mark it ready and hand the book over', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Hana Hold');
  const copy = await availableCopy(world);

  const book = await openAs(reader, `catalog/${copy.bookId}`);
  await book.getByRole('button', { name: 'Place Hold' }).first().click();
  await expect(book.getByText('An available physical copy has been allocated.')).toBeVisible();

  const desk = await openAs(world.owner, 'circulation');
  await desk.getByRole('tab', { name: 'Hold Waitlist & Ready Copies' }).click();
  const hold = row(desk, reader.name);
  await expect(hold).toContainText('Allocated');
  await hold.getByRole('button', { name: 'Confirm Ready' }).click();
  await expect(hold).toContainText('Ready on Hold Shelf');

  const account = await openAs(reader, 'my-loans');
  await expect(account.getByText('You have books ready for pickup!')).toBeVisible();

  await hold.getByRole('button', { name: 'Checkout Now' }).click();
  await dialog(desk, 'Walk-in Book Checkout').getByRole('button', { name: 'Complete Checkout' }).click();
  await expect(desk.getByText(`Book "${copy.bookTitle}" checked out!`)).toBeVisible();
  await expect(hold.getByRole('button', { name: 'Checkout Now' })).toHaveCount(0);

  await account.reload();
  await expect(account.getByRole('heading', { name: 'Active Loans (1)' })).toBeVisible();
  await expect(account.getByRole('heading', { name: 'My Holds & Reservations (0)' })).toBeVisible();
});
