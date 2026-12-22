import { addReader, call, libraryPath } from '../support/api';
import { makeOverdue } from '../support/db';
import { availableCopy, expect, test } from '../support/fixtures';

test('a reader lands on their home, lists a book and places a hold from the list', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Wanda Wants');
  const copy = await availableCopy(world);

  const page = await openAs(reader, '');
  await expect(page).toHaveURL(new RegExp(`/l/${world.libraryId}/home$`));
  await expect(page.getByRole('heading', { name: 'Hello, Wanda' })).toBeVisible();

  await page.goto(`/l/${world.libraryId}/catalog/${copy.bookId}`);
  await page.getByRole('button', { name: 'Want to read', exact: true }).click();
  await expect(page.getByRole('button', { name: 'On your want-to-read list' })).toBeVisible();

  await page.getByRole('link', { name: /Home/ }).click();
  const fromList = page.getByRole('region', { name: 'On the shelf from your list' });
  await expect(fromList.getByRole('link', { name: copy.bookTitle })).toBeVisible();

  await fromList.getByRole('link', { name: 'Want to read' }).click();
  await page.getByRole('button', { name: `Place hold on ${copy.bookTitle}` }).click();
  await expect(page.getByText('On hold for you')).toBeVisible();
});

test('a reader renews a loan, reads it, and counts it towards a goal', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Rena Renew');
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, {
    barcode: copy.barcode,
    readerUserId: reader.userId,
  });

  const page = await openAs(reader, 'my-loans');
  const renew = page.getByRole('button', { name: `Renew ${copy.bookTitle}` });
  await expect(renew).toBeDisabled();
  await expect(page.getByText("Renewing now wouldn't give you more time.")).toBeVisible();

  await makeOverdue(world.orgId, copy.barcode, -2); // due in two days
  await page.reload();
  await renew.click();
  await expect(page.getByText(/^Renewed\. Now due/)).toBeVisible();
  await expect(renew).toBeDisabled();

  await call('POST', libraryPath(world, '/circulation/return'), world.owner.token, { barcode: copy.barcode });
  await page.goto(`/l/${world.libraryId}/reading`);
  await expect(page.getByRole('link', { name: copy.bookTitle })).toBeVisible();
  await page.getByRole('button', { name: 'Set a goal' }).click();
  await page.getByLabel('Books to read this year').fill('10');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await expect(page.getByRole('heading', { name: '1 of 10 books in' })).toBeVisible();
});

test('the library card still opens with no connection', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Otto Offline');
  const card = await call('GET', libraryPath(world, '/card/me'), reader.token);
  const page = await openAs(reader, 'home');
  await expect(page.getByRole('heading', { name: 'Hello, Otto' })).toBeVisible();
  // The app saves itself and the card in the background.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction((number) => localStorage.getItem('saved_library_cards')?.includes(number), card.cardNumber);

  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole('img', { name: `QR code for card number ${card.cardNumber}` })).toBeVisible();

  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Try again now' }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Otto' })).toBeVisible();
});
