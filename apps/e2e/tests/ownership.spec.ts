import { addReader, call, PASSWORD } from '../support/api';
import { dialog, expect, test } from '../support/fixtures';

test('an owner hands the organization over, and the new owner gives it back', async ({ world, openAs }) => {
  const heir = await addReader(world, 'Next Owner');
  const owner = await openAs(world.owner, 'home');
  await owner.goto('/organization');
  await owner.getByRole('button', { name: 'Hand over ownership' }).click();
  const handOver = dialog(owner, 'Hand over');
  await handOver.getByLabel('New owner').selectOption(heir.userId);
  await handOver.getByLabel('Your password').fill(PASSWORD);
  await handOver.getByRole('button', { name: 'Send the offer' }).click();
  await expect(owner.getByRole('button', { name: 'Take the offer back' })).toBeVisible();

  const theirs = await openAs(heir, 'home');
  await theirs.goto('/account');
  await theirs.getByRole('button', { name: 'Accept' }).click();
  await dialog(theirs, 'Become the owner of').getByRole('button', { name: 'Become the owner' }).click();
  await expect(theirs.getByText(/^You now own/)).toBeVisible();
  await theirs.goto('/organization');
  await expect(theirs.getByRole('button', { name: 'Hand over ownership' })).toBeVisible();

  await owner.goto('/organization');
  await expect(owner.getByRole('heading', { name: 'Organization Hub' })).toBeVisible();
  await expect(owner.getByRole('button', { name: /Hand over|Take the offer back/ })).toHaveCount(0);

  // The other tests need their owner.
  const path = `/organizations/${world.orgId}/ownership-offer`;
  await call('POST', path, heir.token, { userId: world.owner.userId, password: PASSWORD });
  await call('POST', `${path}/accept`, world.owner.token);
});
