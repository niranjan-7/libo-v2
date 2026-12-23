import { addReader, call, libraryPath } from '../support/api';
import { makeOverdue } from '../support/db';
import { availableCopy, dialog, expect, test } from '../support/fixtures';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('a full event has a waitlist, and a place that comes free goes to who waited', async ({ world, openAs }) => {
  const first = await addReader(world, 'Fiona First');
  const second = await addReader(world, 'Sven Second');
  const title = `Pottery ${world.runId}`;

  const staff = await openAs(world.owner, 'events');
  await staff.getByRole('button', { name: 'Add an event' }).click();
  const add = dialog(staff, 'Add an event');
  await add.getByLabel('Kind').selectOption('WORKSHOP');
  await add.getByLabel('Name').fill(title);
  await add.getByLabel('Date').fill(inDays(4));
  await add.getByLabel('Starts').fill('15:00');
  await add.getByLabel('Ends').fill('16:30');
  await add.getByLabel('Place', { exact: false }).first().fill('Studio');
  await add.getByLabel('Places').fill('1');
  await add.getByRole('button', { name: 'Save' }).click();
  await expect(staff.getByRole('listitem').filter({ hasText: title })).toContainText('1 of 1 places free');

  const early = await openAs(first, 'events');
  await early.getByRole('button', { name: new RegExp(`^Sign up: ${title}`) }).click();
  await expect(early.getByText("You're going")).toBeVisible();

  const late = await openAs(second, 'events');
  await late.getByRole('button', { name: new RegExp(`^Join the waitlist: ${title}`) }).click();
  await expect(late.getByText("You're number 1 in line")).toBeVisible();

  await early.getByRole('button', { name: new RegExp(`^(Can't come|Leave the waitlist): ${title}`) }).click();
  await dialog(early, 'Give up your place?').getByRole('button', { name: 'Give up the place' }).click();
  await expect(early.getByText("You're going")).toHaveCount(0);
  await late.reload();
  await expect(late.getByText("You're going")).toBeVisible();

  await staff.getByRole('button', { name: new RegExp(`^Who is coming: ${title}`) }).click();
  await expect(dialog(staff, title).getByText('Sven Second')).toBeVisible();
});

test('a parent adds a child, holds a book for them, and their limits hold at the desk', async ({ world, openAs }) => {
  const parent = await addReader(world, 'Paula Parent');
  const page = await openAs(parent, 'family');
  await page.getByRole('button', { name: 'Add a child' }).click();
  const add = dialog(page, 'Add a child');
  await add.getByLabel("Child's name").fill('Mia Parent');
  await add.getByLabel('Date of birth').fill(inDays(-9 * 365));
  await add.getByLabel('Only books for children').uncheck();
  await add.getByRole('checkbox', { name: /parent or legal guardian/ }).check();
  await add.getByRole('button', { name: 'Add child' }).click();
  await expect(page.getByRole('heading', { name: 'Mia Parent' })).toBeVisible();

  const { children } = await call('GET', libraryPath(world, '/family'), parent.token);
  const mia = children[0];
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, { barcode: copy.barcode, readerUserId: mia.userId });
  await makeOverdue(world.orgId, copy.barcode, -2); // due in two days
  await page.reload();
  await page.getByRole('button', { name: /^Renew .* for Mia Parent$/ }).click();
  await expect(page.getByText(/is renewed/)).toBeVisible();

  await page.getByRole('button', { name: 'Limits for Mia Parent' }).click();
  const limits = dialog(page, 'Limits for Mia Parent');
  await limits.getByLabel('Most books at a time').fill('1');
  await limits.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('at most 1 book at a time')).toBeVisible();
  const next = await availableCopy(world);
  await expect(
    call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, { barcode: next.barcode, readerUserId: mia.userId }),
  ).rejects.toThrow(/limit \(1\)/);

  // From the book's own page, for the child
  await page.goto(`/l/${world.libraryId}/catalog`);
  const { items } = await call('GET', libraryPath(world, '/catalog?limit=20'), parent.token);
  const other = items.find((b: { title: string; availableCopies: number }) => b.title !== copy.bookTitle && b.availableCopies > 0);
  await page.goto(`/l/${world.libraryId}/catalog/${other.bookId}`);
  await page.getByRole('button', { name: 'Hold for Mia' }).click();
  await expect(page.getByText(/Hold placed for Mia Parent/)).toBeVisible();

  const desk = await openAs(world.owner, 'circulation');
  await desk.getByLabel('Library card number', { exact: true }).fill(mia.card.cardNumber);
  await desk.keyboard.press('Enter');
  await desk.getByRole('button', { name: 'Family', exact: true }).click();
  await expect(dialog(desk, "Mia Parent's family").getByText('Paula Parent')).toBeVisible();
});

test('a finished challenge earns a badge, and a public profile shows only what was chosen', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Rita Reader');
  const friend = await addReader(world, 'Finn Friend');
  const title = `One book ${world.runId}`;
  const staff = await openAs(world.owner, 'community?tab=challenges');
  await staff.getByRole('button', { name: 'Add a challenge' }).click();
  const add = dialog(staff, 'Add a challenge');
  await add.getByLabel('Name').fill(title);
  await add.getByLabel('Books to read').fill('1');
  await add.getByLabel('Last day').fill(inDays(20));
  await add.getByRole('button', { name: 'Save' }).click();
  await expect(staff.getByRole('heading', { name: title })).toBeVisible();

  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, { barcode: copy.barcode, readerUserId: reader.userId });
  await call('POST', libraryPath(world, '/circulation/return'), world.owner.token, { barcode: copy.barcode });
  const page = await openAs(reader, 'community?tab=challenges');
  await expect(page.getByRole('region', { name: title })).toContainText('Finished');

  await page.getByRole('button', { name: 'Readers' }).click();
  await page.getByText('Public profile', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your profile is public.')).toBeVisible();

  const friendPage = await openAs(friend, 'community?tab=readers');
  await friendPage.getByRole('button', { name: 'Follow Rita Reader', exact: true }).click();
  await expect(friendPage.getByRole('button', { name: 'Following Rita Reader' })).toBeVisible();
  await friendPage.getByRole('button', { name: 'Rita Reader', exact: true }).click();
  const profile = dialog(friendPage, 'Rita Reader');
  await expect(profile.getByText(title)).toBeVisible(); // the badge
  await expect(profile.getByRole('heading', { name: 'Books read' })).toHaveCount(0); // not chosen
});
