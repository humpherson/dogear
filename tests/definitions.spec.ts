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
  throw new Error('Only local Supabase is allowed.');
const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const users: string[] = [],
  sources: string[] = [];
test.afterEach(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  users.length = 0;
  for (const id of sources)
    await admin.from('books').delete().eq('source_id', id);
  sources.length = 0;
});
async function login(page: Page) {
  const email = `definition-browser-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`,
    password = 'Definition-browser-123';
  const account = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(account.error).toBeNull();
  users.push(account.data.user!.id);
  const owner = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (await owner.auth.signInWithPassword({ email, password })).error,
  ).toBeNull();
  const source = `OL${Date.now()}81W`;
  sources.push(source);
  const saved = await owner.rpc('save_quote_with_book_result', {
    book: {
      source: 'open_library',
      source_id: source,
      title: 'Words to Explore',
      authors: ['Book Author'],
    },
    quote: { text: 'An existing quote.' },
  });
  expect(saved.error).toBeNull();
  await page.goto('#/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Your library.' }).waitFor();
  return { owner, parent: saved.data[0].library_entry.id };
}
async function add(page: Page) {
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/words\/new$/);
  await page.getByRole('button', { name: /^Choose Words to Explore/ }).click();
  await expect(page.getByLabel('The words you want to keep')).not.toBeFocused();
}

test('shows cancellable photo-code loading feedback before starting OCR', async ({
  page,
}) => {
  await login(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ocrRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/ocr/')) ocrRequests.push(request.url());
  });
  // Install before mounting the editor so idle/intent preloads are held too.
  await page.route('**/assets/ImageTextDialog-*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await add(page);
  const trigger = page.getByRole('button', {
    name: 'Extract text from image',
    exact: true,
  });
  const status = page
    .getByRole('status')
    .filter({ hasText: 'Loading photo tools…' });
  const dialog = page.getByRole('dialog', { name: 'Extract text from image' });
  try {
    await trigger.click();
    await expect(status).toBeVisible();
    const spinner = status.locator('.spinner');
    await expect(spinner).toBeVisible();
    await expect(spinner).toHaveCSS('animation-name', 'none');
    await expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(ocrRequests).toEqual([]);
    await status.getByRole('button', { name: 'Cancel' }).click();
    await expect(status).toHaveCount(0);
    const response = page.waitForResponse((response) =>
      /\/assets\/ImageTextDialog-.*\.js/.test(response.url()),
    );
    release();
    await (await response).finished();
    await expect(dialog).toHaveCount(0);
    expect(ocrRequests).toEqual([]);
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect.poll(() => ocrRequests.length).toBeGreaterThan(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    release();
  }
});

test('extracts a cropped photo locally, preserves drafts and saves reviewed words', async ({
  page,
  context,
  isMobile,
}) => {
  test.setTimeout(120000);
  await login(page);
  await add(page);
  await page
    .locator('.quote-form')
    .screenshot({ path: test.info().outputPath('words-editor-camera.png') });
  // Generate a deterministic printed-text fixture without third-party images.
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 2000;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'white';
    context.fillRect(0, 0, 1400, 2000);
    context.fillStyle = 'black';
    context.font = '64px Arial';
    context.fillText('Keep the words that stay.', 60, 150);
    context.fillText('Leave this line behind.', 60, 1700);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const photo = {
    name: 'printed-passage.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  };
  const assetRequests: string[] = [],
    writes: string[] = [];
  context.on('request', (request) => {
    if (request.url().includes('/ocr/')) assetRequests.push(request.url());
    if (!['GET', 'OPTIONS'].includes(request.method()))
      writes.push(request.url());
  });
  const trigger = page.getByRole('button', {
    name: 'Extract text from image',
    exact: true,
  });
  expect(assetRequests).toEqual([]);
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Extract text from image' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => assetRequests.length).toBeGreaterThan(0);
  if (isMobile) {
    const tiles = dialog.locator('.image-text-file');
    const first = (await tiles.nth(0).boundingBox())!;
    const second = (await tiles.nth(1).boundingBox())!;
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(first.width).toBeGreaterThan(page.viewportSize()!.width * 0.85);
    expect(first.height).toBeGreaterThan(150);
    expect(Math.abs(first.height - second.height)).toBeLessThan(2);
  }
  await page.screenshot({
    path: test.info().outputPath('photo-choice-tiles.png'),
  });
  await expect(dialog.locator('input[capture="environment"]')).toHaveAttribute(
    'type',
    'file',
  );
  await dialog.getByLabel('Choose photo').setInputFiles(photo);
  const preview = dialog.getByAltText('Photo to extract text from');
  await expect(preview).toBeVisible();
  await expect(dialog.getByLabel('Choose photo')).toHaveCount(0);
  await expect(dialog.getByLabel('Take photo')).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Clear', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Extract text', exact: true }),
  ).toBeEnabled();
  const bottom = dialog.getByRole('button', {
    name: 'Resize bottom',
    exact: true,
  });
  const handle = (await bottom.boundingBox())!;
  expect(handle.width).toBeGreaterThanOrEqual(44);
  expect(handle.height).toBeGreaterThanOrEqual(44);
  const bounds = (await preview.boundingBox())!;
  const start = {
    x: handle.x + handle.width / 2,
    y: handle.y + handle.height / 2,
  };
  const end = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height * 0.5,
  };
  if (isMobile) {
    // Exercise the browser's real touch-to-pointer path in mobile Chromium.
    const touch = await context.newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [start],
    });
    for (let step = 1; step <= 8; step++) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: start.x + ((end.x - start.x) * step) / 8,
            y: start.y + ((end.y - start.y) * step) / 8,
          },
        ],
      });
    }
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await touch.detach();
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await page.mouse.up();
  }
  // Keyboard adjustments work too, and selection survives viewport changes.
  await bottom.focus();
  await bottom.press('ArrowUp');
  const before = await dialog
    .locator('.ReactCrop__crop-selection')
    .getAttribute('style');
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(
    dialog.getByRole('button', { name: 'Extract text', exact: true }),
  ).toBeInViewport();
  expect(
    await dialog.locator('.ReactCrop__crop-selection').getAttribute('style'),
  ).toBe(before);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('crop-at-320px.png') });
  await dialog
    .getByRole('button', { name: 'Extract text', exact: true })
    .click();
  const text = page.getByLabel('The words you want to keep');
  await expect(text).toHaveValue(/Keep the words that stay\./, {
    timeout: 60000,
  });
  await expect(text).not.toHaveValue(/Leave this line behind/);
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => page.workers().length).toBe(0);
  expect(writes).toEqual([]);
  expect(assetRequests.length).toBeGreaterThan(2);
  const base = new URL(page.url());
  expect(
    assetRequests.every((url) =>
      url.startsWith(`${base.origin}${base.pathname}ocr/`),
    ),
  ).toBe(true);
  // Re-open and cancel without changing the extracted draft.
  await trigger.click();
  await dialog.getByLabel('Choose photo').setInputFiles(photo);
  await expect(preview).toBeVisible();
  await dialog.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(preview).not.toBeVisible();
  await expect(dialog.getByLabel('Choose photo')).toBeFocused();
  await expect(
    dialog.getByRole('button', { name: 'Extract text', exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel('Choose photo').setInputFiles(photo);
  await expect(preview).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Extract text', exact: true }),
  ).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(text).toHaveValue(/Keep the words that stay\./);
  await page.setViewportSize(viewport);
  await text.fill('Keep the words that stay. Reviewed.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(
    page
      .getByText('Keep the words that stay. Reviewed.', { exact: true })
      .first(),
  ).toBeVisible();
  // Editing replaces the card text with a textarea value, so retain its position.
  const card = page.locator('.quote-card').first();
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  await card.getByRole('button', { name: 'Extract text from image' }).click();
  await dialog.getByLabel('Choose photo').setInputFiles(photo);
  await dialog
    .getByRole('button', { name: 'Extract text', exact: true })
    .click();
  await expect(dialog.getByLabel('Extracted text')).toHaveValue(
    /Keep the words that stay\./,
    { timeout: 60000 },
  );
  await expect(card.getByLabel('The words you want to keep')).toHaveValue(
    'Keep the words that stay. Reviewed.',
  );
  await dialog.getByRole('button', { name: 'Append', exact: true }).click();
  await expect(card.getByLabel('The words you want to keep')).toHaveValue(
    /Reviewed\.\n\nKeep the words/,
  );
  await card.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(card.getByLabel('The words you want to keep')).not.toBeVisible();
  await add(page);
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  await page.getByLabel('Word or phrase').fill('passage');
  await page.getByLabel('Meaning', { exact: true }).fill('A previous meaning.');
  await trigger.click();
  await dialog.getByLabel('Choose photo').setInputFiles(photo);
  await dialog
    .getByRole('button', { name: 'Extract text', exact: true })
    .click();
  await expect(dialog.getByLabel('Extracted text')).toHaveValue(
    /Keep the words that stay\./,
    { timeout: 60000 },
  );
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByLabel('Meaning', { exact: true })).toHaveValue(
    /Keep the words that stay\./,
  );
  await expect(page.getByLabel('Word or phrase')).toHaveValue('passage');
  await page
    .getByRole('button', { name: 'Keep this definition', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'passage', exact: true }),
  ).toBeVisible();
  const definition = page.locator('.quote-card').first();
  await definition.getByRole('button', { name: 'Edit', exact: true }).click();
  await definition
    .getByRole('button', { name: 'Extract text from image' })
    .click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(definition.getByLabel('Meaning', { exact: true })).toHaveValue(
    /Keep the words that stay\./,
  );
  expect(
    assetRequests.filter((url) => url.endsWith('/eng.traineddata.gz')),
  ).toHaveLength(1);
});
const meaning = [
  {
    word: 'serendipity',
    meanings: [
      {
        partOfSpeech: 'noun',
        definitions: [
          { definition: 'A fortunate discovery of an unfamiliar color.' },
          { definition: 'An unexpected pleasant result.' },
        ],
      },
    ],
    sourceUrls: ['https://en.wiktionary.org/wiki/serendipity'],
    license: {
      name: 'CC BY-SA 3.0',
      url: 'https://creativecommons.org/licenses/by-sa/3.0/',
    },
  },
];
test('definitions share the quote lifecycle, dictionary selection, filters and private hero', async ({
  page,
}) => {
  const { owner, parent } = await login(page);
  let lookups = 0;
  await page.route('https://api.dictionaryapi.dev/**', async (route) => {
    lookups++;
    await route.fulfill({ json: meaning });
  });
  await add(page);
  await page
    .getByLabel('The words you want to keep')
    .fill('An unsaved quote draft.');
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  await page.getByLabel('Word or phrase').fill('serendipity');
  await page
    .getByLabel('Meaning', { exact: true })
    .fill('My own first explanation.');
  expect(lookups).toBe(0);
  await page.getByRole('button', { name: 'Quote', exact: true }).click();
  await expect(page.getByLabel('The words you want to keep')).toHaveValue(
    'An unsaved quote draft.',
  );
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  await expect(page.getByLabel('Meaning', { exact: true })).toHaveValue(
    'My own first explanation.',
  );
  await page.getByRole('button', { name: 'Find meaning', exact: true }).click();
  await page
    .getByText('A fortunate discovery of an unfamiliar colour.', {
      exact: true,
    })
    .waitFor();
  await expect(page.getByLabel('Meaning', { exact: true })).toHaveValue(
    'My own first explanation.',
  );
  await page
    .getByRole('button', { name: 'Replace meaning', exact: true })
    .first()
    .click();
  await expect(page.getByLabel('Meaning', { exact: true })).toHaveValue(
    'A fortunate discovery of an unfamiliar colour.',
  );
  await page
    .getByRole('button', { name: 'Keep this definition', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`#/books/${parent}$`));
  const card = page.locator('.quote-card').filter({
    has: page.getByRole('heading', { name: 'serendipity', exact: true }),
  });
  await expect(card).toContainText(
    'A fortunate discovery of an unfamiliar colour.',
  );
  await expect(card.getByText(/Based on Free Dictionary API/)).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'CC BY-SA 3.0' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Definitions', exact: true }).click();
  await expect(page.locator('.quote-card')).toHaveCount(1);
  await page.getByLabel('Filter your words').fill('fortunate');
  await expect(card).toBeVisible();
  await page.getByLabel('Filter your words').fill('missing');
  await expect(page.getByText('No words match your filter.')).toBeVisible();
  await page.getByLabel('Filter your words').clear();
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(card.locator('.item-type-switch')).toHaveCount(0);
  await expect(
    page.locator('.quote-form').getByLabel('Word or phrase'),
  ).toHaveValue('serendipity');
  await page
    .locator('.quote-form')
    .getByLabel('Meaning', { exact: true })
    .fill('A happy unexpected discovery.');
  await page
    .locator('.quote-form')
    .getByRole('button', { name: 'Save changes' })
    .click();
  await expect(card).toContainText('A happy unexpected discovery.');
  const stored = await owner
    .from('quotes')
    .select('*')
    .eq('user_book_id', parent)
    .eq('item_type', 'definition')
    .single();
  expect(stored.error).toBeNull();
  expect(stored.data.term).toBe('serendipity');
  expect(stored.data.lookup_attribution.provider).toBe('free-dictionary-api');
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.locator('.book-card').first()).toContainText(
    '1 quote · 1 definition',
  );
  // Refresh until the sampler chooses the definition; with two rows exclusion is deterministic.
  const hero = page.getByRole('region', { name: 'From your library' });
  if (!(await hero.locator('.definition-term').count()))
    await hero.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(
    hero.getByRole('heading', { name: 'serendipity' }),
  ).toBeVisible();
  await expect(
    hero.getByRole('link', { name: 'Words to Explore', exact: true }),
  ).toBeVisible();
  await hero
    .getByRole('link', { name: 'Words to Explore', exact: true })
    .click();
  await card.getByRole('link', { name: 'Move', exact: true }).click();
  const dialog = page.locator('main');
  await expect(dialog.getByLabel('Author or speaker')).toHaveCount(0);
  await dialog
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await dialog
    .getByLabel('Collection name', { exact: true })
    .fill('Vocabulary');
  await dialog.getByRole('button', { name: 'Use this collection' }).click();
  await dialog
    .getByRole('button', { name: 'Save and move', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/collections\//);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Vocabulary' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'serendipity' }),
  ).toBeVisible();
  expect(
    (
      await owner
        .from('quotes')
        .select('id,term,lookup_attribution')
        .eq('id', stored.data.id)
        .single()
    ).data!.term,
  ).toBe('serendipity');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page
    .locator('.quote-card')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete definition', exact: true })
    .click();
  await expect(page.getByText(/No words here yet/)).toBeVisible();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Vocabulary', exact: true }),
  ).toHaveCount(1);
  await expect(
    page.locator('.book-card').filter({ hasText: 'Words to Explore' }),
  ).toContainText('1 quote');
  await expect(
    page.locator('.book-card').filter({ hasText: 'Vocabulary' }),
  ).toContainText('0 words');
});
test('lookup failures and stale requests never block a manually saved definition', async ({
  page,
}) => {
  await login(page);
  await add(page);
  await page.getByRole('button', { name: 'Definition', exact: true }).click();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let attempts = 0;
  await page.route('https://api.dictionaryapi.dev/**', async (route) => {
    attempts++;
    if (route.request().url().endsWith('/old')) {
      await gate;
      await route.fulfill({ json: meaning }).catch(() => {});
    } else
      await route.fulfill({
        status: 404,
        json: { title: 'No Definitions Found' },
      });
  });
  try {
    await page.getByLabel('Word or phrase').fill('old');
    await page.getByRole('button', { name: 'Find meaning' }).click();
    await expect(page.getByText('Finding meanings…')).toBeVisible();
    await page.getByLabel('Word or phrase').fill('déjà vu');
    release();
    await expect(
      page.getByText('A fortunate discovery of an unfamiliar colour.', {
        exact: true,
      }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Find meaning' }).click();
    await expect(page.getByText(/No definition found/)).toBeVisible();
    await page
      .getByLabel('Meaning', { exact: true })
      .fill('A feeling of having experienced something before.');
    await page.getByRole('button', { name: 'Keep this definition' }).click();
    await expect(page.getByRole('heading', { name: 'déjà vu' })).toBeVisible();
    expect(attempts).toBe(2);
    await page.goto('#/quotes/new');
    await expect(
      page.getByRole('heading', { name: 'Keep words.' }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Create a collection', exact: true })
      .click();
    await page
      .getByLabel('Collection name', { exact: true })
      .fill('Personal glossary');
    await page.getByRole('button', { name: 'Use this collection' }).click();
    await page.getByRole('button', { name: 'Definition', exact: true }).click();
    await page.getByLabel('Word or phrase').fill('a phrase of my own');
    await page
      .getByLabel('Meaning', { exact: true })
      .fill('A personally chosen explanation.');
    await page.getByRole('button', { name: 'Keep this definition' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Personal glossary' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'a phrase of my own' }),
    ).toBeVisible();
    expect(attempts).toBe(2);
  } finally {
    release();
  }
});
