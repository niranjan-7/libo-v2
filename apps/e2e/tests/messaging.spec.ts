import { addReader } from '../support/api';
import { dialog, expect, test } from '../support/fixtures';

test('a reader saves a search from the catalog and opens it again', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Searching Reader');
  const page = await openAs(reader, 'catalog?author=weir&genre=Science+Fiction&sort=year');
  await expect(page.getByRole('button', { name: /Stop filtering by author weir/ })).toBeVisible();
  await expect(page.getByText('Project Hail Mary').first()).toBeVisible();
  await expect(page.getByText('The Book Thief')).toHaveCount(0);

  await page.getByRole('button', { name: 'Save this search' }).click();
  const saved = dialog(page, 'Saved searches');
  await expect(saved.getByLabel('Author')).toHaveValue('weir');
  await saved.getByRole('button', { name: 'Save search' }).click();
  const list = saved.getByLabel('Your saved searches');
  await expect(list).toContainText('by weir in Science Fiction');

  await page.reload();
  await expect(page.getByText('The Book Thief').first()).toBeVisible();
  await page.getByRole('button', { name: 'Saved searches' }).click();
  await list.getByRole('button', { name: 'by weir in Science Fiction', exact: true }).click();
  await expect(saved).toBeHidden();
  await expect(page.getByText('The Book Thief')).toHaveCount(0);
  await expect(page.getByText('Project Hail Mary').first()).toBeVisible();
});

test('an owner schedules a report', async ({ world, openAs }) => {
  const page = await openAs(world.owner, 'analytics');
  await page.getByRole('button', { name: 'Schedule a report' }).click();
  await page.getByLabel('How often').selectOption({ label: 'On the 1st of the month' });
  await page.getByRole('checkbox', { name: new RegExp(world.owner.name) }).check();
  await page.getByRole('button', { name: 'Schedule report', exact: true }).click();
  await expect(page.getByText(new RegExp(`On the 1st of the month to ${world.owner.name}`))).toBeVisible();
});
