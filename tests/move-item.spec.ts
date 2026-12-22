import { test, expect, type Page } from '@playwright/test';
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
  for (const id of sources.splice(0))
    await admin.from('books').delete().eq('source_id', id);
});
async function setup(page: Page, definition = false) {
  const email = `move-browser-${Date.now()}@example.test`,
    password = 'Move-browser-123';
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(created.error).toBeNull();
  users.push(created.data.user!.id);
  const owner = createClient(local.API_URL, local.ANON_KEY, options);
  expect(
    (await owner.auth.signInWithPassword({ email, password })).error,
  ).toBeNull();
  const result = await owner.rpc('save_quick_item', {
    item: definition
      ? {
          item_type: 'definition',
          term: 'discovery',
          text: 'An unexpected finding.',
          note: 'Private note',
          credit_source: 'My dictionary',
          lookup_attribution: {
            provider: 'free-dictionary-api',
            source_urls: ['https://example.test/meaning'],
          },
        }
      : {
          text: 'Captured before choosing a destination.',
          note: 'Private note',
          credit_author: 'Original speaker',
          credit_source: 'Original source',
        },
  });
  expect(result.error).toBeNull();
  const saved = result.data![0] as {
    quote_record: { id: string; created_at: string };
    library_entry: { id: string };
  };
  const destination = await owner.rpc('add_library_collection', {
    collection_name: 'Reviewed words',
  });
  expect(destination.error).toBeNull();
  await page.goto('#/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
  await page.goto(`#/words/${saved.quote_record.id}/move`);
  await expect(
    page.getByRole('heading', {
      name: `Move this ${definition ? 'definition' : 'quote'}.`,
    }),
  ).toBeVisible();
  return { owner, saved, destination: destination.data as { id: string } };
}
test('move page keeps edits through destination changes and failures, then commits once', async ({
  page,
}, info) => {
  const { owner, saved, destination } = await setup(page);
  await expect(
    page.getByRole('button', { name: 'Save and move' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: /^Choose Unsorted/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit quote', exact: true }).click();
  await expect(page.locator('.quote-details')).not.toHaveAttribute('open', '');
  const words = page.getByLabel('The words you want to keep');
  await words.fill('Reviewed words, ready to organise.');
  await expect(
    page.getByRole('button', { name: 'Extract text from image' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Done editing' }).click();
  await page.getByRole('button', { name: /^Choose Reviewed words/ }).click();
  await page.getByRole('button', { name: 'Choose another' }).click();
  await expect(
    page.getByText('Reviewed words, ready to organise.', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await page
    .getByLabel('Collection name', { exact: true })
    .fill('Temporary destination');
  await page.getByRole('button', { name: 'Use this collection' }).click();
  expect((await owner.rpc('get_library_entries')).data).toHaveLength(2);
  await page.getByRole('button', { name: 'Choose another' }).click();
  await page.getByRole('button', { name: /^Choose Reviewed words/ }).click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page.getByRole('button', { name: 'Save and move' }),
    ).toBeInViewport();
  }
  await page.setViewportSize(
    info.project.name === 'mobile'
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: info.outputPath('move-page.png'),
    fullPage: true,
  });
  await page.route(
    '**/rest/v1/rpc/move_library_item',
    (route) =>
      route.fulfill({
        status: 500,
        json: { message: 'Temporary move failure' },
      }),
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Save and move' }).click();
  await expect(page.getByRole('alert')).toHaveText('Temporary move failure');
  await expect(
    page.getByText('Reviewed words, ready to organise.', { exact: true }),
  ).toBeVisible();
  const unchanged = await owner
    .from('quotes')
    .select('*')
    .eq('id', saved.quote_record.id)
    .single();
  expect(unchanged.data.text).toBe('Captured before choosing a destination.');
  expect(unchanged.data.collection_id).toBe(saved.library_entry.id);
  await page.getByRole('button', { name: 'Save and move' }).click();
  await expect(page).toHaveURL(new RegExp(`#/collections/${destination.id}$`));
  await expect(page.locator('.quote-card')).toContainText(
    'Reviewed words, ready to organise.',
  );
  await expect(page.locator('.quote-card')).toContainText('Original speaker');
  const stored = await owner
    .from('quotes')
    .select('*')
    .eq('id', saved.quote_record.id)
    .single();
  expect(stored.data.created_at).toBe(saved.quote_record.created_at);
  expect(stored.data.note).toBe('Private note');
  await page
    .locator('.quote-card')
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  await page
    .getByLabel('The words you want to keep')
    .fill('Edited again in place.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  // Direct links and refresh restore owned persisted content, never discarded drafts.
  await page.goto(`#/words/${saved.quote_record.id}/move`);
  await expect(
    page.getByText('Edited again in place.', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit quote', exact: true }).click();
  await expect(page.locator('.quote-details')).not.toHaveAttribute('open', '');
  await words.fill('Discarded edit');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/collections/${destination.id}$`));
  await expect(page.locator('.quote-card')).not.toContainText('Discarded edit');
});

test('move page edits a definition with OCR and moves it into a newly discovered book', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  const { owner, saved } = await setup(page, true);
  const source = `OL${Date.now()}W`;
  sources.push(source);
  let descriptions = 0;
  await page.route('https://openlibrary.org/search.json?*', (route) =>
    route.fulfill({
      json: {
        docs: [
          {
            key: `/works/${source}`,
            title: 'A newly found book',
            author_name: ['Destination writer'],
            first_publish_year: 2001,
          },
        ],
      },
    }),
  );
  await page.route(`https://openlibrary.org/works/${source}.json`, (route) => {
    descriptions++;
    return route.fulfill({
      json: { description: 'Description fetched on selection.' },
    });
  });
  await page
    .getByRole('button', { name: 'Edit definition', exact: true })
    .click();
  await expect(
    page.getByLabel('Author or speaker', { exact: false }),
  ).toHaveCount(0);
  await page.getByLabel('Word or phrase', { exact: true }).fill('recognition');
  await page.getByLabel('Meaning', { exact: true }).fill('');
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 260;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 1400, 260);
    ctx.fillStyle = 'black';
    ctx.font = '60px Arial';
    ctx.fillText('Words found in a photo.', 60, 150);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByRole('button', { name: 'Extract text from image' }).click();
  const photo = page.getByRole('dialog', { name: 'Extract text from image' });
  await photo.getByLabel('Choose photo').setInputFiles({
    name: 'meaning.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  await photo
    .getByRole('button', { name: 'Extract text', exact: true })
    .click();
  await expect(page.getByLabel('Meaning', { exact: true })).toHaveValue(
    'Words found in a photo.',
    { timeout: 60000 },
  );
  await page
    .getByRole('button', { name: 'Find a new book', exact: true })
    .click();
  await page.getByRole('combobox', { name: 'Find a book' }).fill('newly found');
  await page.getByRole('option', { name: /A newly found book/ }).click();
  await expect.poll(() => descriptions).toBe(1);
  await expect(
    page.getByRole('button', { name: 'Save and move' }),
  ).toBeEnabled();
  expect((await owner.rpc('get_library_entries')).data).toHaveLength(2);
  await page.screenshot({
    path: info.outputPath('move-definition-edited.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Save and move' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'A newly found book' }),
  ).toBeVisible();
  await expect(page.locator('.quote-card')).toContainText('recognition');
  const stored = await owner
    .from('quotes')
    .select('*')
    .eq('id', saved.quote_record.id)
    .single();
  expect(stored.data.text).toBe('Words found in a photo.');
  expect(stored.data.lookup_attribution).toBeNull();
  expect(stored.data.credit_author).toBeNull();
  expect(stored.data.credit_source).toBe('My dictionary');
  expect(stored.data.created_at).toBe(saved.quote_record.created_at);
  await page.goto(`#/words/${crypto.randomUUID()}/move`);
  await expect(
    page.getByRole('heading', { name: 'These words aren’t available.' }),
  ).toBeVisible();
});

test('a delayed move response cannot restore private data after signing out', async ({
  page,
}) => {
  const { saved } = await setup(page);
  await page.getByRole('button', { name: /^Choose Reviewed words/ }).click();
  let release!: () => void, arrived!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const received = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  await page.route('**/rest/v1/rpc/move_library_item', async (route) => {
    const response = await route.fetch();
    arrived();
    await held;
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Save and move' }).click();
  await received;
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Sign in', exact: true }),
  ).toBeVisible();
  const email = `move-next-${Date.now()}@example.test`,
    password = 'Next-account-123';
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(created.error).toBeNull();
  users.push(created.data.user!.id);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  const settled = page.waitForResponse('**/rest/v1/rpc/move_library_item');
  release();
  await settled;
  await expect(page).toHaveURL(/#\/library$/);
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  await expect(
    page.getByText('Captured before choosing a destination.'),
  ).toHaveCount(0);
  await page.goto(`#/words/${saved.quote_record.id}/move`);
  await expect(
    page.getByRole('heading', { name: 'These words aren’t available.' }),
  ).toBeVisible();
});
