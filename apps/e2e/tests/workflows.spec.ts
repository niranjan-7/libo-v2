import { addReader, call, CopyRow, libraryPath, World } from '../support/api';
import { availableCopy, dialog, expect, row, test } from '../support/fixtures';

test('a suggested book is approved, arrives and reaches the catalog', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Asking Reader');
  const title = `Wanted Book ${Date.now()}`;
  const page = await openAs(reader, 'catalog');
  await page.getByPlaceholder(/Search by work title/).fill(title);
  await page.getByRole('link', { name: 'Suggest it' }).click();
  await expect(page.getByLabel('Title')).toHaveValue(title);
  await page.getByLabel('Author').fill('New Writer');
  await page.getByRole('button', { name: 'Suggest book' }).click();
  await expect(page.getByRole('button', { name: `Take back your vote for ${title}, 1 vote` })).toBeVisible();

  const desk = await openAs(world.owner, 'suggestions');
  const item = desk.getByRole('listitem').filter({ hasText: title });
  await item.getByRole('button', { name: 'Approve' }).click();
  await dialog(desk, `Order "${title}"?`).getByRole('button', { name: 'Approve' }).click();
  await expect(item).toContainText('On order');
  await item.getByRole('button', { name: "It's here" }).click();
  const arrived = dialog(desk, 'Add the book that arrived');
  await arrived.getByRole('button', { name: 'Import 1 book (1 copy)' }).click();
  await arrived.getByRole('button', { name: 'Done' }).click();
  await expect(item).toHaveCount(0);

  await page.goto(`/l/${world.libraryId}/suggestions?show=closed`);
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
});

test('a copy moves from one branch to another', async ({ world, openAs }) => {
  const branch = await call('POST', `/organizations/${world.orgId}/libraries`, world.owner.token, {
    name: 'Second Branch',
    slug: `second-${Date.now().toString(36)}`,
  });
  const second: World = { ...world, libraryId: branch.libraryId ?? branch.library.libraryId };
  await call('POST', libraryPath(second, '/catalog/seed'), world.owner.token);
  const onShelf = async (w: World): Promise<CopyRow[]> =>
    (await call('GET', libraryPath(w, '/inventory?status=AVAILABLE&limit=100'), world.owner.token)).items;
  const there = new Set((await onShelf(second)).map((c) => c.barcode));
  const copy = (await onShelf(world)).find((c) => there.has(c.barcode))!;

  const page = await openAs(world.owner, 'transfers');
  await page.getByRole('button', { name: 'Send a copy' }).click();
  const send = dialog(page, 'Send a copy to another branch');
  await send.getByLabel('To').selectOption({ label: 'Second Branch' });
  await send.getByLabel("Copy's barcode", { exact: true }).fill(copy.barcode);
  await send.getByRole('button', { name: 'Send copy' }).click();
  await expect(row(page, copy.barcode)).toContainText('On its way');

  await page.goto(`/l/${second.libraryId}/transfers`);
  await row(page, copy.barcode).getByRole('button', { name: 'Receive' }).click();
  const receive = dialog(page, `Receive "${copy.bookTitle}"`);
  await receive.getByLabel('Its shelf here').selectOption({ index: 1 });
  // Both branches were filled with the same demo copies, so this barcode is taken.
  await receive.getByRole('button', { name: 'Receive copy' }).click();
  await expect(receive.getByRole('alert')).toContainText('already has the barcode');
  const barcode = `MOVED-${Date.now()}`;
  await receive.getByLabel('New barcode').fill(barcode);
  await receive.getByRole('button', { name: 'Receive copy' }).click();
  await expect(page.getByRole('button', { name: 'Print label' })).toBeVisible();
  const { items } = await call('GET', libraryPath(second, `/inventory?search=${barcode}`), world.owner.token);
  expect(items).toMatchObject([{ status: 'AVAILABLE', bookId: copy.bookId }]);
});

test('a reader checks out at the kiosk, and only the PIN leaves it', async ({ world, openAs }) => {
  const reader = await addReader(world, 'Kiosk Reader');
  const card = await call('GET', libraryPath(world, '/card/me'), reader.token);
  const copy = await availableCopy(world);
  const page = await openAs(world.owner, 'circulation');
  await page.getByRole('button', { name: 'Self-Checkout' }).click();
  const setup = dialog(page, 'Self-checkout kiosk');
  await setup.getByLabel('PIN', { exact: true }).fill('2468');
  await setup.getByLabel('PIN again').fill('2468');
  await setup.getByRole('button', { name: 'Start kiosk mode here' }).click();

  await expect(page.getByRole('heading', { name: 'Borrow your books here' })).toBeVisible();
  await page.goto(`/l/${world.libraryId}/members`); // the address bar leads nowhere else
  await expect(page.getByRole('heading', { name: 'Borrow your books here' })).toBeVisible();
  // As a hand-held scanner does it: types into whatever has the focus, then Enter
  await expect(page.getByLabel('Library card number')).toBeFocused();
  await page.keyboard.type(card.cardNumber);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Hello, Kiosk' })).toBeVisible();
  await expect(page.getByLabel('Book barcode')).toBeFocused();
  await page.keyboard.type(copy.barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Borrowed now').first()).toContainText(copy.bookTitle);
  await page.getByRole('button', { name: "I'm done" }).click();
  await page.getByRole('button', { name: 'Finish' }).click();

  await page.getByRole('button', { name: 'Staff: leave kiosk mode' }).click();
  const leave = dialog(page, 'Leave kiosk mode');
  await leave.getByLabel('PIN').fill('1111');
  await leave.getByRole('button', { name: 'Leave' }).click();
  await expect(leave.getByRole('alert')).toContainText("isn't right");
  await leave.getByLabel('PIN').fill('2468');
  await leave.getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
});
