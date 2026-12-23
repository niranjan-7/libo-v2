import { addReader, call, libraryPath } from '../support/api';
import { availableCopy, dialog, expect, test } from '../support/fixtures';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('a magazine issue is checked in, shows up in the catalog, and is read here only', async ({ world, openAs }) => {
  const title = `Monthly ${world.runId}`;
  const page = await openAs(world.owner, 'copy-care?tab=periodicals');
  await page.getByRole('button', { name: 'Add a magazine or newspaper' }).click();
  const add = dialog(page, 'Add a magazine or newspaper');
  await add.getByLabel('Title').fill(title);
  await add.getByLabel('Shelf').selectOption({ index: 1 });
  await add.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: `Check in an issue of ${title}` }).click();
  const issue = dialog(page, `Check in ${title}`);
  await issue.getByLabel('Issue').fill('Winter issue');
  await issue.getByRole('button', { name: 'Check in', exact: true }).click();
  await expect(issue.getByText(/Checked in as CP-/)).toBeVisible();
  await issue.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Winter issue' })).toBeVisible();
  await expect(page.getByText('Read in the library only').first()).toBeVisible();
});

test('a reader gives a book, and it reaches the shelf with their name', async ({ world, openAs }) => {
  const donor = await addReader(world, 'Gita Giver');
  const title = `Given Book ${world.runId}`;
  const page = await openAs(donor, 'suggestions?show=donations');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel("Show my name on the book's page").check();
  await page.getByRole('button', { name: 'Offer this book' }).click();
  await expect(page.getByText('Offered', { exact: true })).toBeVisible();

  const desk = await openAs(world.owner, 'suggestions?show=donations');
  await desk.getByRole('button', { name: `Accept ${title}` }).click();
  await dialog(desk, `Accept "${title}"?`).getByRole('button', { name: 'Accept' }).click();
  await desk.getByRole('button', { name: `It's here: ${title}` }).click();
  const arrived = dialog(desk, 'Add the book that arrived');
  await arrived.getByRole('button', { name: 'Import 1 book (1 copy)' }).click();
  await arrived.getByRole('button', { name: 'Done' }).click();

  await page.reload();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByText('Given to the library by Gita Giver')).toBeVisible();
  await page.getByRole('button', { name: 'Add a quote or note' }).click();
  await page.getByRole('textbox', { name: /^Quote/ }).fill('A line worth keeping');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('A line worth keeping')).toBeVisible();
});

test('a volunteer takes a shift, and a blind date stays blind until the desk', async ({ world, openAs }) => {
  const helper = await addReader(world, 'Hema Helper');
  const title = `Sort returns ${world.runId}`;
  await call('POST', libraryPath(world, '/shifts'), world.owner.token, { title, notes: '', date: inDays(3), startTime: '10:00', endTime: '12:00', places: 1 });
  const page = await openAs(helper, 'events?tab=shifts');
  await page.getByRole('button', { name: new RegExp(`^I can help: ${title}`) }).click();
  await expect(page.getByText('Waiting for an answer')).toBeVisible();
  const desk = await openAs(world.owner, 'events?tab=shifts');
  await desk.getByRole('button', { name: new RegExp(`^Say yes to Hema Helper for ${title}`) }).click();
  await expect(desk.getByRole('listitem').filter({ hasText: title })).toContainText('1 of 1 person found');
  await page.reload();
  await expect(page.getByText("You're on")).toBeVisible();

  const copy = await availableCopy(world);
  const teaser = `Something ${world.runId} you would never expect.`;
  await desk.goto(`/l/${world.libraryId}/community?tab=blind-dates`);
  await desk.getByRole('button', { name: 'Add a blind date' }).click();
  const add = dialog(desk, 'Add a blind date');
  await add.getByLabel("Copy's barcode").fill(copy.barcode);
  await add.getByLabel('Teaser').fill(teaser);
  await add.getByLabel('Kind of book').fill('Surprise');
  await add.getByRole('button', { name: 'Add it' }).click();
  await expect(desk.getByText(/Write that on the wrapping/)).toBeVisible();
  await page.goto(`/l/${world.libraryId}/community?tab=blind-dates`);
  await expect(page.getByText(teaser)).toBeVisible();
  await expect(page.getByText(copy.bookTitle)).toHaveCount(0);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, { barcode: copy.barcode, readerUserId: helper.userId });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Community' })).toBeVisible();
  await expect(page.getByText(teaser)).toHaveCount(0);
});

test('seats are counted at the desk, and a shelf label opens its page', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Sita Sitter');
  const settings = await openAs(world.owner, 'settings');
  const card = settings.getByRole('region', { name: 'Seat count' });
  await card.getByText('Count seats', { exact: true }).click();
  await card.getByRole('button', { name: 'Add a room' }).click();
  await card.getByLabel('Name of room 1').fill('Quiet room');
  await card.getByLabel('Seats in room 1').fill('12');
  await card.getByRole('button', { name: 'Save seat count' }).click();
  await expect(settings.getByText('Saved.')).toBeVisible();

  const { open } = await call('GET', libraryPath(world, '/seats'), world.owner.token);
  test.skip(!open, 'The library is closed right now, so nothing is counted.');
  await settings.goto(`/l/${world.libraryId}/today`);
  await settings.getByRole('button', { name: 'Someone sat down in Quiet room' }).click();
  await expect(settings.getByText('1 of 12')).toBeVisible();
  const page = await openAs(reader, 'home');
  await expect(page.getByText('Quiet room: 11 of 12 seats free')).toBeVisible();

  const [shelf] = await call('GET', libraryPath(world, '/locations/shelves'), world.owner.token);
  await page.goto(`/l/${world.libraryId}/shelf/${shelf.locationId}`);
  await expect(page.getByRole('heading', { name: `Shelf ${shelf.code}` })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link').first()).toBeVisible();
});
