import { addReader, call, libraryPath } from '../support/api';
import { expect, test } from '../support/fixtures';

test('an owner halves the late fines of a plan, and readers see it before choosing', async ({ world, openAs }) => {
  const { planId } = await call('POST', libraryPath(world, '/plans'), world.owner.token, {
    name: 'Half Fines', maxLoans: 5, maxHolds: 5, loanDays: 14, fee: 0, validMonths: null,
  });
  const owner = await openAs(world.owner, 'settings');
  await owner.getByLabel('Half Fines', { exact: true }).fill('50');
  await owner.getByRole('button', { name: 'Save Fine Rules' }).click();
  await expect(owner.getByText('Fine rules saved.')).toBeVisible();
  await expect(owner.getByText('Late fines are 50% of the usual')).toBeVisible(); // in the list of plans

  const reader = await openAs(await addReader(world, 'Plan Reader'), 'card');
  await expect(reader.getByText('Late fines are 50% of the usual')).toBeVisible();

  await call('POST', libraryPath(world, `/plans/${planId}/open`), world.owner.token, { open: false });
});
