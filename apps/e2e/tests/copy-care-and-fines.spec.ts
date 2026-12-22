import { addReader, call, libraryPath } from '../support/api';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('a copy returned damaged is replaced, from the desk to the new copy on the shelf', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Careless Reader');
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, {
    barcode: copy.barcode,
    readerUserId: reader.userId,
  });
  const page = await openAs(world.owner, 'circulation');
  await row(page, copy.barcode).getByRole('button', { name: 'Return' }).click();
  const giveBack = dialog(page, 'Physical Copy Return');
  await giveBack.getByRole('combobox').selectOption('DAMAGED');
  await giveBack.getByLabel('Ask for this copy to be replaced').check();
  await giveBack.getByRole('button', { name: 'Complete Return' }).click();
  await expect(giveBack).toBeHidden();
  const fee = dialog(page, 'This copy came back worse');
  await fee.getByRole('button', { name: 'No charge' }).click();
  await expect(fee).toBeHidden();

  await page.getByRole('link', { name: 'Copy Care' }).or(page.getByRole('button', { name: 'Copy Care' })).first().click();
  const request = row(page, copy.barcode);
  await expect(request).toContainText('Damaged');
  await request.getByRole('button', { name: 'Approve' }).click();
  await request.getByRole('button', { name: 'Mark ordered' }).click();
  await expect(request).toContainText('Ordered');
  await request.getByRole('button', { name: 'Received' }).click();
  const newBarcode = `NEW-${Date.now()}`;
  const receive = dialog(page, 'The new copy is here');
  await receive.getByRole('textbox').fill(newBarcode);
  await receive.getByRole('button', { name: 'Add new copy' }).click();
  await expect(page.getByText(`${newBarcode} has taken the place of ${copy.barcode}.`)).toBeVisible();
  await page.getByRole('button', { name: 'Closed' }).click();
  await expect(row(page, copy.barcode)).toContainText(newBarcode);
});

test('staff count a shelf, leave, come back and finish', async ({ world, openAs }) => {
  const copy = await availableCopy(world);
  const page = await openAs(world.owner, 'copy-care?tab=stocktake');
  await page.getByRole('button', { name: 'Start counting' }).click();
  await page.getByLabel('Shelf you are at').selectOption({ index: 1 });
  const box = page.getByLabel('Scan each copy on the shelf');
  await box.fill(copy.barcode);
  await box.press('Enter');
  await box.fill('NOT-A-BOOK');
  await box.press('Enter');
  await expect(page.getByLabel('Latest scans')).toContainText('Unknown barcode');
  await page.getByRole('button', { name: 'All stocktakes' }).click();
  await page.getByRole('button', { name: 'Carry on' }).click();
  await expect(row(page, 'NOT-A-BOOK')).toBeVisible();
  await page.getByRole('button', { name: 'Finish stocktake' }).click();
  await expect(page.getByText(/^Finished .* 0 marked as lost/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  expect((await download).suggestedFilename()).toMatch(/^stocktake-branch-.*\.csv$/);
});

test('a reader asks for a fine to be waived and gets part of it off', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Sorry Reader');
  await call('POST', libraryPath(world, '/fines'), world.owner.token, {
    readerUserId: reader.userId,
    fineType: 'DAMAGE_FEE',
    amount: 80,
  });
  const mine = await openAs(reader, 'my-loans');
  await mine.getByRole('button', { name: 'Ask to waive' }).click();
  const ask = dialog(mine, 'Ask for this fine to be waived');
  await ask.getByLabel('What happened?').fill('The rain got in');
  await ask.getByRole('button', { name: 'Send request' }).click();
  await expect(mine.getByText('Waiver requested')).toBeVisible();

  const desk = await openAs(world.owner, 'circulation');
  await desk.getByRole('tab', { name: /Waiver Requests/ }).click();
  await expect(desk.getByText('The rain got in')).toBeVisible();
  await desk.getByRole('button', { name: 'Answer' }).click();
  const answer = dialog(desk, 'Answer this request');
  await answer.getByLabel('Decision').selectOption({ label: 'Waive part of it' });
  await answer.getByLabel(/Amount to waive/).fill('50');
  await answer.getByRole('button', { name: 'Send answer' }).click();
  await expect(desk.getByText('Answer sent to the reader.')).toBeVisible();

  await mine.reload();
  await expect(mine.getByText(/50\.00 taken off/)).toBeVisible();
  await expect(mine.getByText(/30\.00/).first()).toBeVisible();
});
