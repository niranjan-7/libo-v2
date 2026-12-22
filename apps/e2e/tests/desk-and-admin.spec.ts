import { addReader, call, emailFor, libraryPath, PASSWORD } from '../support/api';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('an admin makes a volunteer role, and it opens only the desk', async ({ world, openAs }) => {
  const helper = await addReader(world, 'Vera Volunteer');
  const reader = await addReader(world, 'Bookish Borrower');
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, {
    barcode: copy.barcode,
    readerUserId: reader.userId,
  });

  const admin = await openAs(world.owner, 'settings');
  await admin.getByRole('button', { name: 'New role' }).click();
  const make = dialog(admin, 'New role');
  await make.getByRole('textbox').fill('Volunteer');
  await make.getByRole('checkbox', { name: /Lend books/ }).uncheck();
  await make.getByRole('button', { name: 'Save role' }).click();
  await admin.getByRole('button', { name: 'Add a person to Volunteer' }).click();
  const who = dialog(admin, 'Who is a Volunteer?');
  await who.getByLabel('Reader').selectOption(helper.userId);
  await who.getByRole('button', { name: 'Give this role' }).click();
  await expect(admin.getByRole('button', { name: 'Take Volunteer away from Vera Volunteer' })).toBeVisible();

  const desk = await openAs(helper, 'today');
  await expect(desk.getByRole('heading', { name: 'Today at the desk' })).toBeVisible();
  await expect(desk.getByRole('link', { name: 'Asking to join' })).toHaveCount(0);
  await expect(desk.getByRole('link', { name: 'Copy Inventory' })).toHaveCount(0);
  await desk.goto(`/l/${world.libraryId}/settings`); // not theirs: back to the catalog
  await expect(desk).toHaveURL(/\/catalog$/);
  await desk.goto(`/l/${world.libraryId}/circulation`);
  const loan = row(desk, copy.barcode);
  await expect(loan.getByRole('button', { name: 'Return' })).toBeVisible();
  await expect(loan.getByRole('button', { name: 'Renew' })).toHaveCount(0);
  await expect(desk.getByRole('button', { name: 'Checkout Copy' })).toHaveCount(0);
  await loan.getByRole('button', { name: 'Return' }).click();
  await dialog(desk, 'Physical Copy Return').getByRole('button', { name: 'Complete Return' }).click();
  await expect(desk.getByText('Book returned successfully')).toBeVisible();

  await admin.getByRole('button', { name: 'Take Volunteer away from Vera Volunteer' }).click();
  await expect(admin.getByRole('button', { name: 'Take Volunteer away from Vera Volunteer' })).toHaveCount(0);
  await desk.goto(`/l/${world.libraryId}/today`);
  await expect(desk).toHaveURL(/\/catalog$/);
});

test('an imported member can borrow at once, and chooses a password with their link', async ({ page, world }) => {
  const email = emailFor(world.runId, 'imported');
  const { results } = await call('POST', libraryPath(world, '/members/import'), world.owner.token, {
    rows: [{ name: 'Imported Ines', email, cardNumber: 'OLD-4411' }],
    sendEmails: false,
  });
  const found = await call('GET', libraryPath(world, '/card/lookup/OLD-4411'), world.owner.token);
  const copy = await availableCopy(world);
  await call('POST', libraryPath(world, '/circulation/checkout'), world.owner.token, {
    barcode: copy.barcode,
    readerUserId: found.userId,
  });

  const link = `/welcome#${results[0].token}`;
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Welcome, Imported Ines' })).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('New password again').fill(PASSWORD);
  await page.locator('form').getByRole('button').last().click();
  await expect(page).toHaveURL(/\/l\//);
  await page.goto(`/l/${world.libraryId}/my-loans`);
  await expect(page.getByText(copy.bookTitle).first()).toBeVisible();

  const again = await page.context().browser()!.newPage();
  await again.goto(new URL(link, page.url()).href); // works once
  await expect(again.getByText("This link doesn't work")).toBeVisible();
  await again.close();
});

test('a notice reaches readers, who can put it away', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Noticing Reader');
  const staff = await openAs(world.owner, 'notices');
  await staff.getByRole('button', { name: 'New notice' }).click();
  const write = dialog(staff, 'New notice');
  await write.getByLabel('Title').fill('Closed for stocktaking');
  await write.locator('button[type=submit]').click();
  await expect(write).toBeHidden();

  const mine = await openAs(reader, 'home');
  await expect(mine.getByText('Closed for stocktaking')).toBeVisible();
  await mine.getByRole('button', { name: 'Hide notice: Closed for stocktaking' }).click();
  await mine.reload();
  await expect(mine.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(mine.getByText('Closed for stocktaking')).toHaveCount(0);
});

test('a reader takes a plan and claims something they lost', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Planning Reader');
  await call('POST', libraryPath(world, '/plans'), world.owner.token, {
    name: 'Student', maxLoans: 6, maxHolds: 3, loanDays: 21, fee: 0, validMonths: 12,
  });
  await call('POST', libraryPath(world, '/found-items'), world.owner.token, {
    description: 'Blue umbrella', foundWhere: 'Reading room', privateNote: '', foundOn: new Date().toISOString().slice(0, 10),
  });
  const mine = await openAs(reader, 'card');
  await mine.getByRole('button', { name: 'Choose Student' }).click();
  await mine.getByRole('dialog').locator('button').last().click();
  await expect(mine.getByRole('button', { name: 'Choose Student' })).toHaveCount(0);

  await mine.goto(`/l/${world.libraryId}/lost-found`);
  await mine.getByRole('button', { name: 'This is mine: Blue umbrella' }).click();
  await mine.getByRole('dialog').getByRole('textbox').fill('Wooden handle, one bent rib');
  await mine.getByRole('button', { name: 'Send claim' }).click();
  await expect(mine.getByRole('button', { name: 'Not mine after all' })).toBeVisible();
});
