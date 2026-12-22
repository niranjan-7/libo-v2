import { dialog, expect, test } from '../support/fixtures';

test('books are imported from a spreadsheet and show up in the catalog', async ({ world, openAs }) => {
  // Unique per attempt: importing the same title twice would only add copies.
  const tag = Date.now().toString(36);
  const titles = [`Tidal Clocks ${tag}`, `A Field Guide to Fog ${tag}`];
  const csv = [
    'Title,Authors,Genre,Year,Copies',
    `${titles[0]},Mira Sen; Tom Hale,Fiction,2019,2`,
    `${titles[1]},Ada Moss,Non-Fiction,2021,1`,
  ].join('\n');

  const page = await openAs(world.owner, 'catalog');
  await page.getByRole('button', { name: 'Import books' }).click();
  const importer = dialog(page, 'Import books');
  await importer.getByRole('tab', { name: 'From a spreadsheet' }).click();
  await importer.getByLabel('CSV file', { exact: true }).setInputFiles({
    name: 'books.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(importer.getByLabel('Title, row 1')).toHaveValue(titles[0]);
  await expect(importer.getByLabel('Authors, row 1')).toHaveValue('Mira Sen; Tom Hale');

  await importer.getByRole('button', { name: 'Import 2 books (3 copies)' }).click();
  await expect(importer.getByText('2 new books, 3 copies added')).toBeVisible();
  await importer.getByRole('button', { name: 'Done' }).click();

  await page.getByPlaceholder('Search by work title, author name, or ISBN...').fill(tag);
  for (const title of titles) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
});
