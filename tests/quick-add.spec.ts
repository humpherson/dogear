import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
const local = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], {
    encoding: 'utf8',
  }),
);
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(local.API_URL))
  throw new Error('Local Supabase required.');
const options = { auth: { persistSession: false } };
const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, options);
const users: string[] = [],
  sources: string[] = [];
test.afterEach(async () => {
  for (const id of users.splice(0)) await admin.auth.admin.deleteUser(id);
  for (const source of sources.splice(0))
    await admin.from('books').delete().eq('source_id', source);
});

test('Quick add captures OCR and definitions, creates empty entries, organises and explicitly deletes', async ({
  page,
}) => {
  test.setTimeout(120000);
  const email = `quick-browser-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`,
    password = 'Quick-browser-123';
  const account = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(account.error).toBeNull();
  users.push(account.data.user!.id);
  const owner = createClient(local.API_URL, local.ANON_KEY, options);
  expect(
    (await owner.auth.signInWithPassword({ email, password })).error,
  ).toBeNull();
  await page.goto('#/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  await expect(page.locator('.library-grid > a').first()).toContainText(
    'Add book or collection',
  );
  const quick = page
    .getByRole('navigation')
    .getByRole('link', { name: 'Quick add', exact: true });
  await quick.click();
  const text = page.getByLabel('The words you want to keep');
  await expect(text).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect((await owner.rpc('get_library_entries')).data).toEqual([]);
  // Real OCR in the immediate editor, with no parent selection.
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 250;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'white';
    context.fillRect(0, 0, 1400, 250);
    context.fillStyle = 'black';
    context.font = '60px Arial';
    context.fillText('Words before organisation.', 60, 140);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: 'Extract text from image' }).click();
  const photo = page.getByRole('dialog', { name: 'Extract text from image' });
  await photo.getByLabel('Choose photo').setInputFiles({
    name: 'words.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  await photo
    .getByRole('button', { name: 'Extract text', exact: true })
    .click();
  await expect(text).toHaveValue('Words before organisation.', {
    timeout: 60000,
  });
  await page.route(
    '**/rest/v1/rpc/save_quick_item',
    (route) =>
      route.fulfill({
        status: 500,
        json: { message: 'Temporary save failure' },
      }),
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Temporary save failure');
  await expect(text).toHaveValue('Words before organisation.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Unsorted', exact: true }),
  ).toBeVisible();
  const collectionUrl = page.url();
  await page
    .getByRole('button', { name: 'Edit collection', exact: true })
    .click();
  await page
    .getByLabel('Collection name', { exact: true })
    .fill('Capture tray');
  await page
    .getByRole('button', { name: 'Save collection', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Capture tray', exact: true }),
  ).toBeVisible();
  await quick.click();
  await text.fill('A draft for another time.');
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  await page.getByLabel('Word or phrase').fill('serendipity');
  await page.getByLabel('Meaning', { exact: true }).fill('A happy discovery.');
  await page.getByRole('button', { name: 'Quote', exact: true }).click();
  await expect(text).toHaveValue('A draft for another time.');
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(collectionUrl);
  await expect(page.locator('.quote-card')).toHaveCount(2);
  // Explicitly add an empty collection and a new book.
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page.getByRole('link', { name: /Add book or collection/ }).click();
  await page.getByRole('button', { name: 'Collection', exact: true }).click();
  await page
    .getByLabel('Collection name', { exact: true })
    .fill('Future notes');
  await page
    .getByRole('button', { name: 'Add collection', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Future notes', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/No words here yet/)).toBeVisible();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const source = `OL${Date.now()}77W`;
  sources.push(source);
  await page.route('https://openlibrary.org/search.json?**', (route) =>
    route.fulfill({
      json: {
        docs: [
          {
            key: `/works/${source}`,
            title: 'A future book',
            author_name: ['A Writer'],
          },
        ],
      },
    }),
  );
  await page.route(`https://openlibrary.org/works/${source}.json`, (route) =>
    route.fulfill({ json: { description: 'A book for future words.' } }),
  );
  await page.getByRole('link', { name: /Add book or collection/ }).click();
  await page.getByRole('combobox').fill('A future book');
  await page.getByRole('option').first().click();
  expect((await owner.from('user_books').select('id')).data).toHaveLength(0);
  await page.getByRole('button', { name: 'Add book', exact: true }).click();
  await expect(page).toHaveURL(/#\/books\/[^/]+$/);
  await expect(
    page.getByRole('heading', { name: 'A future book', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.quote-card')).toHaveCount(0);
  const bookUrl = page.url();
  await page.goto(collectionUrl);
  const quotation = page
    .locator('.quote-card')
    .filter({ hasText: 'Words before organisation.' });
  await quotation.getByRole('button', { name: 'Move', exact: true }).click();
  const move = page.getByRole('alertdialog');
  await move
    .getByLabel('Destination')
    .selectOption({ label: 'A future book — Book' });
  await move.getByRole('button', { name: 'Move quote', exact: true }).click();
  await expect(page).toHaveURL(bookUrl);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete quote', exact: true })
    .click();
  await expect(page).toHaveURL(bookUrl);
  await expect(page.getByText(/No words here yet/)).toBeVisible();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(page.locator('.library-grid > a').first()).toContainText(
      'Add book or collection',
    );
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto(collectionUrl);
  await page
    .getByRole('button', { name: 'Delete collection', exact: true })
    .click();
  const deletion = page.getByRole('alertdialog');
  await expect(deletion).toContainText('permanently deleted');
  await deletion.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.quote-card')).toHaveCount(1);
  await page
    .getByRole('button', { name: 'Delete collection', exact: true })
    .click();
  await deletion
    .getByRole('button', { name: 'Delete collection and words', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(
    page.locator('.book-card').filter({ hasText: 'Capture tray' }),
  ).toHaveCount(0);
  await quick.click();
  await text.fill('A new beginning.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Unsorted', exact: true }),
  ).toBeVisible();
  expect(page.url()).not.toBe(collectionUrl);
});
