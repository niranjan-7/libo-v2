import { readFile } from 'fs/promises';
import { availableCopy, expect, test } from '../support/fixtures';

test('the copy inventory report downloads as a spreadsheet', async ({ world, openAs }) => {
  const copy = await availableCopy(world);
  const page = await openAs(world.owner, 'analytics');

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Copy inventory' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^inventory-\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByText(`Downloaded ${download.suggestedFilename()}`)).toBeVisible();

  const lines = (await readFile(await download.path(), 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/);
  expect(lines[0]).toMatch(/^Barcode,Title,Authors/);
  expect(lines.some((line) => line.startsWith(copy.barcode) && line.includes('AVAILABLE'))).toBe(true);
});
