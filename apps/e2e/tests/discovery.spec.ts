import { addReader, call, libraryPath, World } from '../support/api';
import { expect, test } from '../support/fixtures';

/** An organization has at most three branches, so a repeated run uses the one from before. */
async function northBranch(world: World): Promise<World> {
  const { libraries } = await call('GET', `/organizations/${world.orgId}`, world.owner.token);
  const existing = libraries.find((l: { name: string }) => l.name === 'North Branch');
  const branch =
    existing ??
    (await call('POST', `/organizations/${world.orgId}/libraries`, world.owner.token, { name: 'North Branch', slug: `north-${Date.now().toString(36)}` }));
  const north = { ...world, libraryId: branch.libraryId ?? branch.library.libraryId };
  if (!existing) await call('POST', libraryPath(north, '/catalog/seed'), world.owner.token);
  return north;
}

test('a reader finds a book by typo, suggestion and filters', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Searching Sam');
  const page = await openAs(reader, 'catalog');
  const search = page.getByRole('combobox', { name: 'Search the catalog' });

  await search.fill('midnigt libary');
  await page.getByRole('button', { name: 'The Midnight Library', exact: true }).click();
  await expect(search).toHaveValue('The Midnight Library');
  await expect(page.getByRole('heading', { name: 'The Midnight Library', level: 3 })).toBeVisible();

  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Published from').fill('2500');
  await expect(page.getByText('No Books Found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).click();

  await search.pressSequentially('midn');
  await expect(page.getByRole('option', { name: /The Midnight Library/ })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.getByRole('heading', { name: 'The Midnight Library', level: 1 })).toBeVisible();
});

test('a reader has a book sent from another branch', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Faraway Fay');
  const north = await northBranch(world);
  const title = `Northern Lights ${Date.now()}`;
  const { results } = await call('POST', libraryPath(north, '/catalog/import'), world.owner.token, {
    rows: [{ title, authors: ['Nora North'], copies: 1 }],
    findCovers: false,
  });

  const page = await openAs(reader, `catalog/${results[0].bookId}`);
  const elsewhere = page.getByRole('region', { name: 'At other branches' });
  await expect(elsewhere).toContainText('1 at North Branch');
  await expect(elsewhere.getByRole('button', { name: /^Collect/ })).toHaveCount(0); // not a member there
  await elsewhere.getByRole('button', { name: /^Have it sent here/ }).click();
  await page.getByRole('button', { name: 'Place the hold' }).click();
  await expect(page.getByText('North Branch is asked to send its copy.')).toBeVisible();
  await expect(elsewhere).toHaveCount(0); // promised now

  const desk = await openAs(world.owner, 'transfers');
  await desk.goto(`/l/${north.libraryId}/transfers`);
  await expect(desk.getByRole('row').filter({ hasText: title })).toBeVisible();
});
