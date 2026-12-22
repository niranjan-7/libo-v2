import { Page } from '@playwright/test';
import { addReader, PASSWORD } from '../support/api';
import { expirePasswordLinks } from '../support/db';
import { dialog, expect, test } from '../support/fixtures';
import { openMailbox } from '../support/mailbox';

const NEW = 'a-brand-new-one';

const signIn = async (page: Page, email: string, password: string) => {
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('form').getByRole('button', { name: 'Sign In' }).click();
};

test('a reader changes their password, and other devices are signed out', async ({ page, world, openAs }) => {
  const reader = await addReader(world, 'Changing Reader');
  const mine = await openAs(reader, 'home');
  await page.goto('/');
  await signIn(page, reader.email, PASSWORD);
  await expect(page).toHaveURL(/\/home$/);

  await mine.goto('/account');
  await mine.getByRole('button', { name: 'Change password' }).click();
  const change = dialog(mine, 'Change password');
  await change.getByLabel('Current password').fill('not-the-password');
  await change.getByLabel('New password', { exact: true }).fill(NEW);
  await change.getByLabel('New password again').fill(NEW);
  await change.getByRole('button', { name: 'Save new password' }).click();
  await expect(change.getByRole('alert')).toContainText("password isn't right");
  await change.getByLabel('Current password').fill(PASSWORD);
  await change.getByRole('button', { name: 'Save new password' }).click();
  await expect(change).toBeHidden();
  await expect(mine.getByText('This device')).toBeVisible();

  await page.getByRole('link', { name: 'Catalog & Search' }).click();
  await signIn(page, reader.email, PASSWORD);
  await expect(page.getByText('Invalid email or password')).toBeVisible();
  await page.locator('input[type=password]').fill(NEW);
  await page.locator('form').getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Catalog & Search' })).toBeVisible();
});

test('a forgotten password is replaced through an emailed link that expires and works once', async ({ page, world, openAs }) => {
  const reader = await addReader(world, 'Forgetful Reader');
  const signedIn = await openAs(reader, 'home');
  const mailbox = await openMailbox();
  try {
    const askForLink = async (count: number) => {
      await page.getByRole('button', { name: 'Send the link' }).click();
      await expect(page.getByRole('status')).toContainText('Check your email');
      await expect.poll(() => mailbox.to(reader.email).length).toBe(count);
      return mailbox.to(reader.email)[count - 1].match(/http\S+\/reset-password#\S+/)![0];
    };
    const choose = async (link: string) => {
      await page.goto(link);
      await expect(page).toHaveURL(/\/reset-password$/); // the token is gone from the address
      await page.getByLabel('New password', { exact: true }).fill(NEW);
      await page.getByLabel('New password again').fill(NEW);
      await page.getByRole('button', { name: 'Save new password' }).click();
    };

    await page.goto('/');
    await page.locator('input[type=email]').fill(reader.email);
    await page.getByRole('link', { name: 'Forgotten your password?' }).click();
    await expect(page.getByLabel('Email address')).toHaveValue(reader.email);
    const late = await askForLink(1);
    await expirePasswordLinks(reader.userId);
    await choose(late);
    await expect(page.getByRole('alert')).toContainText('expired or was already used');

    await page.getByRole('link', { name: 'Get a new link' }).click();
    await page.getByLabel('Email address').fill(reader.email);
    const link = await askForLink(2);
    await choose(link);
    await expect(page.getByRole('status')).toContainText('Your password is changed');
    await page.getByRole('link', { name: 'Sign in' }).click();
    await expect(page.locator('input[type=password]')).toBeVisible();
    await choose(link);
    await expect(page.getByRole('alert')).toContainText('expired or was already used');

    await page.goto('/');
    await signIn(page, reader.email, NEW);
    await expect(page).toHaveURL(/\/home$/);
    await signedIn.reload();
    await expect(signedIn.locator('input[type=password]')).toBeVisible();
  } finally {
    await mailbox.close();
  }
});
