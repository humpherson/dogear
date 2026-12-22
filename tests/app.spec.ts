import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/types/database';
import type { SavedQuote } from '../src/services/quotesService';
const local = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], {
    encoding: 'utf8',
  }),
);
const admin = createClient<Database>(local.API_URL, local.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const created: string[] = [];
const fixtureSources: string[] = [];
async function mailLink(email: string, subject: string) {
  let id = '';
  await expect
    .poll(
      async () => {
        const response = await fetch(
          `${local.MAILPIT_URL || 'http://127.0.0.1:54324'}/api/v1/messages`,
        );
        const data = (await response.json()) as {
          messages: {
            ID: string;
            Subject: string;
            To: { Address: string }[];
          }[];
        };
        id =
          data.messages.find(
            (m) =>
              m.Subject.toLowerCase().includes(subject) &&
              m.To.some((to) => to.Address === email),
          )?.ID || '';
        return id;
      },
      { timeout: 20000 },
    )
    .not.toBe('');
  const response = await fetch(
    `${local.MAILPIT_URL || 'http://127.0.0.1:54324'}/api/v1/message/${id}`,
  );
  const body = (await response.json()) as { HTML: string };
  const link = body.HTML.match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/)?.[1];
  if (!link) throw new Error('No authentication link found in local email');
  return link.replace(/&amp;/g, '&');
}
async function signup(page: Page) {
  const email = `browser-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  created.push(email);
  await page.goto('#/signup');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Reading-words-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  await page.goto(await mailLink(email, 'confirm'));
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
  return email;
}
async function checkA11y(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}
test.afterEach(async () => {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  for (const user of data.users)
    if (created.includes(user.email || ''))
      await admin.auth.admin.deleteUser(user.id);
  created.length = 0;
  if (fixtureSources.length)
    await admin.from('books').delete().in('source_id', fixtureSources);
  fixtureSources.length = 0;
});
test('shows startup feedback then a static homepage quote without a database request', async ({
  page,
}) => {
  let releaseScript!: () => void;
  const scriptGate = new Promise<void>((resolve) => {
    releaseScript = resolve;
  });
  let quoteRequests = 0;
  await page.route('**/assets/index-*.js', async (route) => {
    await scriptGate;
    await route.continue();
  });
  await page.route('**/rest/v1/rpc/get_random_homepage_quote', (route) => {
    quoteRequests++;
    return route.abort();
  });
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('', { waitUntil: 'commit' });
    await expect(page.locator('.app-startup')).toContainText(
      'Opening dog-eared…',
    );
    await expect(page.locator('.startup-spinner')).toBeVisible();
    await expect(page.locator('.app-startup .wordmark-logo')).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator('.app-startup .wordmark-logo')
          .evaluate((image) => (image as HTMLImageElement).naturalWidth > 0),
      )
      .toBe(true);
    releaseScript();
    await expect(page.locator('.lead')).toBeVisible();
    await expect(page.locator('.literary-card blockquote')).toBeVisible();
    await expect(page.locator('.literary-card .loading-indicator')).toHaveCount(
      0,
    );
    expect(quoteRequests).toBe(0);
    await expect(page.locator('.wordmark-logo')).toHaveCount(2);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const logo of await page.locator('.wordmark-logo').all()) {
        await expect(logo).toBeVisible();
        await expect(logo).toHaveAttribute(
          'src',
          /\/dog-eared-logo-animated\.svg$/,
        );
        await expect
          .poll(() =>
            logo.evaluate(
              (image) => (image as HTMLImageElement).naturalWidth > 0,
            ),
          )
          .toBe(true);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await checkA11y(page);
  } finally {
    releaseScript();
  }
});

test('landing, private-route refresh, callback errors, and accessibility', async ({
  page,
}) => {
  await page.goto('');
  await expect(page.getByText('A little quip', { exact: true })).toBeVisible();
  await expect(page.locator('.lead')).toHaveText(
    'A little space for words that matter. Give them a place to live — a personal collection of quotes, quips, and lines worth remembering.',
  );
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB');
  const shown = page.locator('.literary-card blockquote');
  await expect(shown).toBeVisible();
  const attribution = await page.locator('.literary-card .muted').innerText();
  expect([
    'Wrong Hands · 2024',
    'Dark Matter · 2016',
    'The Last Dance · 2023',
  ]).toContain(attribution);
  await expect(
    page.getByRole('heading', { name: /Keep the words/ }),
  ).toBeVisible();
  await checkA11y(page);
  await page.keyboard.press('Tab');
  await page.getByRole('link', { name: 'Skip to content' }).press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.goto('#/library');
  await expect(
    page.getByRole('heading', { name: 'Welcome back.' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Welcome back.' }),
  ).toBeVisible();
  await checkA11y(page);
  await page.goto(
    '?auth=callback#error=access_denied&error_description=Expired%20link',
  );
  await expect(page.getByRole('alert')).toContainText('Expired link');
  await expect(page).toHaveURL(/#\/auth\/callback$/);
});
test('resets scroll for page changes and browser back/forward navigation', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient<Database>(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const parents: string[] = [];
  for (let i = 0; i < 2; i++) {
    const source = `OL${Date.now()}${i}64W`;
    fixtureSources.push(source);
    const saved = await owner.rpc('save_quote_with_book_result', {
      book: {
        source: 'open_library',
        source_id: source,
        title: `Scroll book ${i}`,
        authors: ['A Writer'],
      },
      quote: {
        text: Array.from(
          { length: 60 },
          (_, line) => `A line to keep, number ${line}.`,
        ).join('\n'),
      },
    });
    expect(saved.error).toBeNull();
    parents.push((saved.data![0].library_entry as { id: string }).id);
  }
  await page.goto(`#/books/${parents[0]}`);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Scroll book 0', exact: true }),
  ).toBeVisible();
  const scrollDown = async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(100);
  };
  const atTop = async () =>
    expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await scrollDown();
  // DOM activation avoids Playwright scrolling the header into view before the
  // click, which would conceal the navigation bug this regression exercises.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Library', exact: true })
    .evaluate((link) => (link as HTMLElement).click());
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
  await atTop();
  await scrollDown();
  await page
    .locator('.book-card')
    .filter({ hasText: 'Scroll book 1' })
    .evaluate((link) => (link as HTMLElement).click());
  await expect(
    page.getByRole('heading', { name: 'Scroll book 1', exact: true }),
  ).toBeVisible();
  await atTop();
  await scrollDown();
  await page.goBack();
  await expect(page).toHaveURL(/#\/library$/);
  await atTop();
  await scrollDown();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`#/books/${parents[1]}$`));
  await atTop();
});

test('cached navigation, compact reads, intent prefetch and confirmed mutations work during slow reads', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const source = `OL${Date.now()}W`;
  fixtureSources.push(source);
  const metadata = {
    source: 'open_library',
    source_id: source,
    title: 'A Fast Library Book',
    authors: ['A Writer'],
    description: 'Stored description loaded on demand.',
    cover_url: 'https://covers.openlibrary.org/b/id/1-M.jpg?default=false',
  };
  const first = await owner.rpc('save_quote_with_book_result', {
    book: metadata,
    quote: { text: 'First cached passage.' },
  });
  const second = await owner.rpc('save_quote_with_book_result', {
    book: metadata,
    quote: { text: 'Second cached passage.' },
  });
  expect(first.error).toBeNull();
  expect(second.error).toBeNull();
  let releaseLibrary!: () => void,
    releaseHero!: () => void,
    releaseDetails!: () => void,
    releaseQuotes!: () => void,
    releaseBackground!: () => void;
  const libraryGate = new Promise<void>((resolve) => {
    releaseLibrary = resolve;
  });
  const heroGate = new Promise<void>((resolve) => {
    releaseHero = resolve;
  });
  const detailsGate = new Promise<void>((resolve) => {
    releaseDetails = resolve;
  });
  const quotesGate = new Promise<void>((resolve) => {
    releaseQuotes = resolve;
  });
  const backgroundGate = new Promise<void>((resolve) => {
    releaseBackground = resolve;
  });
  const reads = { library: 0, hero: 0, details: 0, quotes: 0 };
  let blockBackground = false;
  await page.route('https://covers.openlibrary.org/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="46" height="68"><rect width="46" height="68" fill="tan"/></svg>',
    }),
  );
  await page.route('**/rest/v1/rpc/get_library_entries', async (route) => {
    reads.library++;
    await (blockBackground ? backgroundGate : libraryGate);
    await route.continue().catch(() => undefined);
  });
  await page.route('**/rest/v1/rpc/get_library_entry', async (route) => {
    reads.details++;
    await (blockBackground ? backgroundGate : detailsGate);
    await route.continue().catch(() => undefined);
  });
  await page.route('**/rest/v1/quotes?*', async (route) => {
    if (route.request().method() === 'GET') {
      reads.quotes++;
      await (blockBackground ? backgroundGate : quotesGate);
    }
    await route.continue().catch(() => undefined);
  });
  await page.route('**/rest/v1/rpc/get_random_library_item', async (route) => {
    reads.hero++;
    await (blockBackground ? backgroundGate : heroGate);
    await route.continue().catch(() => undefined);
  });
  try {
    await page.reload();
    await expect.poll(() => reads.library).toBe(1);
    await expect.poll(() => reads.hero).toBe(1);
    const response = page.waitForResponse((value) =>
      value.url().endsWith('/rest/v1/rpc/get_library_entries'),
    );
    releaseHero();
    releaseLibrary();
    const summary = await (await response).json();
    expect(summary[0].books).not.toHaveProperty('description');
    expect(summary[0].books).not.toHaveProperty('isbn_10');
    const card = page
      .locator('.book-card')
      .filter({ has: page.getByRole('heading', { name: metadata.title }) });
    await expect(card).toBeVisible();
    await expect(card.locator('img')).toHaveAttribute('loading', 'lazy');
    await expect(card.locator('img')).toHaveAttribute('decoding', 'async');
    await card.focus();
    await expect.poll(() => reads.details).toBe(1);
    await expect.poll(() => reads.quotes).toBe(1);
    await card.click();
    await expect(
      page.getByRole('heading', { name: metadata.title }),
    ).toBeVisible();
    await expect(page.getByText('Loading your words…')).toBeVisible();
    releaseDetails();
    await expect(
      page.getByText('About this book', { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText(metadata.description)).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'View on Open Library' }),
    ).toHaveCount(0);
    await expect(page.getByText('Loading your words…')).toBeVisible();
    releaseQuotes();
    await expect(
      page.getByText('First cached passage.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Second cached passage.', { exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.locator('.book-card').click();
    await expect(
      page.getByText('First cached passage.', { exact: true }),
    ).toBeVisible();
    expect(reads).toEqual({ library: 1, hero: 1, details: 1, quotes: 1 });
    blockBackground = true;
    await page
      .getByRole('button', { name: 'Edit', exact: true })
      .first()
      .click();
    await page
      .getByLabel('The words you want to keep')
      .fill('Confirmed edit with reads blocked.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(
      page.getByText('Confirmed edit with reads blocked.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel('The words you want to keep')).toHaveCount(0);
    expect(reads.details).toBe(1);
    expect(reads.quotes).toBe(1);
    await page
      .getByRole('button', { name: 'Delete', exact: true })
      .first()
      .click();
    await page
      .getByRole('button', { name: 'Delete quote', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Your words (1)' }),
    ).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page
      .getByRole('button', { name: 'Delete quote', exact: true })
      .click();
    await expect(page.getByText(/No words here yet/)).toBeVisible();
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await expect(page.locator('.book-card')).toHaveCount(1);
    await expect(page.locator('.book-card')).toContainText('0 words');
  } finally {
    releaseLibrary();
    releaseHero();
    releaseDetails();
    releaseQuotes();
    releaseBackground();
  }
});

test('header Sign in opens without another page-code download', async ({
  page,
}) => {
  await page.goto('');
  await expect(page.locator('.lead')).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const extraScripts: string[] = [];
  await page.route('**/assets/*.js', async (route) => {
    extraScripts.push(route.request().url());
    await gate;
    await route.continue();
  });
  try {
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Sign in', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Welcome back.' }),
    ).toBeVisible({ timeout: 1500 });
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    expect(extraScripts).toEqual([]);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(
      page.getByRole('heading', { name: 'Find your way back.' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Back to sign in' }).click();
    await expect(
      page.getByRole('heading', { name: 'Welcome back.' }),
    ).toBeVisible();
    await page
      .getByRole('link', { name: 'Create an account', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Begin your library.' }),
    ).toBeVisible();
    expect(extraScripts).toEqual([]);
  } finally {
    release();
  }
});

test('book search visibly spins and keeps its status after the field loses focus', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route('https://openlibrary.org/search.json?*', async (route) => {
    if (++attempts <= 3) {
      await gate;
      await route.fulfill({ status: 503, json: { message: 'Unavailable' } });
    } else {
      await route.fulfill({ json: { docs: [] } });
    }
  });
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await signup(page);
    await expect(
      page.getByText('Your first dog-eared is waiting.'),
    ).toBeVisible();
    await page
      .locator('.page-heading')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await expect(page.getByLabel('Book catalogue')).toHaveCount(0);
    const input = page.getByRole('combobox', { name: 'Find a book' });
    const spinner = page.locator('.search-field-icon .spinner');
    await input.fill('A slow book');
    await expect(spinner).toBeVisible();
    await expect(input).toHaveAttribute('aria-busy', 'true');
    const rotation = await spinner.evaluate(async (element) => {
      const before = getComputedStyle(element).transform;
      await new Promise((resolve) => setTimeout(resolve, 160));
      return {
        before,
        after: getComputedStyle(element).transform,
        animation: getComputedStyle(element).animationName,
      };
    });
    expect(rotation.animation).toBe('loading-spin');
    expect(rotation.after).not.toBe(rotation.before);
    await page.getByRole('heading', { name: 'Keep words.' }).click();
    await expect(spinner).toBeVisible();
    await expect(page.locator('.search [role="status"]')).toHaveText(
      'Searching Open Library…',
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(
      await spinner.evaluate(
        (element) => getComputedStyle(element).animationName,
      ),
    ).toBe('none');
    await expect(page.locator('.search [role="status"]')).toHaveText(
      'Searching Open Library…',
    );
    await checkA11y(page);
    release();
    await expect(page.locator('.search [role="alert"]')).toContainText(
      'Open Library is unavailable',
    );
    expect(attempts).toBe(3);
    await expect(spinner).toHaveCount(0);
    await expect(input).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'Retry search' }).click();
    await expect(page.locator('.search [role="status"]')).toHaveText(
      'No books found. Try another title or author.',
    );
    await expect(spinner).toHaveCount(0);
  } finally {
    release();
  }
});

test('Add words opens without waiting for more page code or a fresh library request', async ({
  page,
}) => {
  await signup(page);
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let libraryReads = 0;
  const extraScripts: string[] = [];
  await page.route('**/rest/v1/rpc/get_library_entries', async (route) => {
    libraryReads++;
    await gate;
    await route.continue().catch(() => undefined);
  });
  await page.route('**/assets/*.js', async (route) => {
    extraScripts.push(route.request().url());
    await gate;
    await route.continue();
  });
  await page.route('**/rest/v1/rpc/get_library_entry', async (route) => {
    libraryReads++;
    await gate;
    await route.continue();
  });
  try {
    await page
      .locator('.page-heading')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Keep words.' }),
    ).toBeVisible({ timeout: 1500 });
    await expect(
      page.getByRole('combobox', { name: 'Find a book' }),
    ).toBeVisible();
    expect(
      extraScripts.some((url) => /AddQuotePage-[\w-]+\.js/.test(url)),
    ).toBe(false);
    expect(libraryReads).toBe(0);
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Your library.' }),
    ).toBeVisible();
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Keep words.' }),
    ).toBeVisible({ timeout: 1500 });
    expect(
      extraScripts.some((url) => /AddQuotePage-[\w-]+\.js/.test(url)),
    ).toBe(false);
    expect(libraryReads).toBe(0);
  } finally {
    release();
  }
});

test('real signup, quote lifecycle, refresh and navigation logout', async ({
  page,
}) => {
  const source = `OL${Date.now()}W`;
  fixtureSources.push(source);
  await page.route('https://openlibrary.org/search.json?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fulfill({
      json: {
        docs: [
          {
            key: `/works/${source}`,
            title: 'A Book for Keeping',
            author_name: ['A. Reader'],
            first_publish_year: 2020,
          },
        ],
      },
    });
  });
  await page.route(`https://openlibrary.org/works/${source}.json`, (route) =>
    route.fulfill({
      json: { description: { value: 'A story worth remembering.' } },
    }),
  );
  await page.route(
    '**/rest/v1/rpc/save_quote_with_book_result',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signup(page);
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  await expect(page.locator('.library-quote-hero')).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
  await page
    .locator('.page-heading')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Find a new book' }),
  ).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Filter your library')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Find a book' }).fill('A Book');
  await expect(page.locator('.search .spinner')).toBeVisible();
  await page.getByRole('combobox', { name: 'Find a book' }).press('ArrowDown');
  await expect(page.locator('.search li[role=option]')).toBeVisible();
  await page.getByRole('combobox', { name: 'Find a book' }).press('ArrowDown');
  await page.getByRole('combobox', { name: 'Find a book' }).press('Enter');
  await expect(page.getByText('A story worth remembering.')).toBeVisible();
  await page
    .getByLabel('The words you want to keep')
    .fill('The words we carry become a part of us.');
  await page.locator('.quote-details > summary').click();
  await page.getByLabel(/Page or location/).fill('xiv');
  await page.getByLabel(/A note to yourself/).fill('Come back to this.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(
    page.getByRole('button', { name: 'Saving…', exact: true }),
  ).toBeDisabled();
  await expect(page.locator('.quote-form .spinner')).toBeVisible();
  await expect(
    page.getByText('The words we carry become a part of us.', { exact: true }),
  ).toBeVisible();
  await checkA11y(page);
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const singleHero = page.getByRole('region', {
    name: 'From your library',
  });
  await expect(singleHero.locator('blockquote')).toHaveText(
    'The words we carry become a part of us.',
  );
  await expect(
    singleHero.getByRole('button', { name: 'Refresh', exact: true }),
  ).toBeDisabled();
  await singleHero
    .getByRole('link', { name: 'A Book for Keeping', exact: true })
    .click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByLabel('The words you want to keep')
    .fill('An edited thought.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByText('An edited thought.', { exact: true }),
  ).toBeVisible();
  const bookUrl = page.url();
  let externalRequests = 0;
  const countExternal = (request: { url: () => string }) => {
    if (request.url().startsWith('https://openlibrary.org/'))
      externalRequests++;
  };
  page.on('request', countExternal);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Choose from your library' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Choose from your library' }),
  ).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('combobox', { name: 'Find a book' })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Find a new book' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Find a book' }),
  ).toBeVisible();
  await expect(page.getByLabel('Filter your library')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose from your library' }).click();
  await page.getByLabel('Filter your library').fill('A. Reader');
  await checkA11y(page);
  await page
    .getByRole('button', { name: /^Choose A Book for Keeping/ })
    .click();
  await page.getByLabel('The words you want to keep').fill('Another passage.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your words (2)' }),
  ).toBeVisible();
  await expect(page).toHaveURL(bookUrl);
  expect(externalRequests).toBe(0);
  page.off('request', countExternal);
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByText('2 quotes')).toBeVisible();
  const hero = page.getByRole('region', {
    name: 'From your library',
  });
  await expect(hero.locator('blockquote')).toBeVisible();
  const firstHeroText = await hero.locator('blockquote').innerText();
  expect(['An edited thought.', 'Another passage.']).toContain(firstHeroText);
  await hero.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(hero.locator('blockquote')).not.toHaveText(firstHeroText);
  await expect(hero).not.toContainText('Come back to this.');
  const heroBounds = await hero.boundingBox();
  const headingBounds = await page
    .locator('.library-content .page-heading')
    .boundingBox();
  expect(heroBounds!.x).toBe(0);
  expect(heroBounds!.width).toBe(page.viewportSize()!.width);
  expect(heroBounds!.y).toBeGreaterThanOrEqual(
    headingBounds!.y + headingBounds!.height,
  );
  const gridBounds = await page.locator('.library-grid').boundingBox();
  expect(heroBounds!.y).toBeGreaterThanOrEqual(
    gridBounds!.y + gridBounds!.height,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  );
  await page.screenshot({
    path: `test-results/library-hero-${test.info().project.name}.png`,
  });

  await expect(
    page.getByRole('heading', { name: 'A Book for Keeping' }),
  ).toHaveCount(1);
  await checkA11y(page);
  await page
    .locator('.book-card')
    .filter({ has: page.getByRole('heading', { name: 'A Book for Keeping' }) })
    .click();
  await page
    .getByRole('button', { name: 'Delete', exact: true })
    .first()
    .click();
  await checkA11y(page);
  await page.getByRole('button', { name: 'Delete quote', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your words (1)' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete quote', exact: true }).click();
  await expect(page.getByText(/No words here yet/)).toBeVisible();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.locator('.book-card')).toContainText('0 words');
  await expect(page.locator('.library-quote-hero')).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Settings', exact: true }),
  ).toHaveCount(0);
  await page.goto('#/settings');
  await expect(page).toHaveURL(/#\/library$/);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back.' }),
  ).toBeVisible();
});
test('password recovery follows the actual local email redirect', async ({
  page,
}) => {
  const email = await signup(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(
    page.getByRole('heading', { name: 'Find your way back.' }),
  ).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('If an account exists');
  await page.goto(await mailLink(email, 'reset'));
  await expect(
    page.getByRole('heading', { name: 'A fresh start.' }),
  ).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('Changed-words-456');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
  await page.goto('#/update-password');
  await expect(
    page.getByRole('heading', { name: 'Request a new reset link' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back.' }),
  ).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Changed-words-456');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your library.' }),
  ).toBeVisible();
});

test('switching accounts in the same browser clears private library data', async ({
  page,
}) => {
  const password = 'Separate-libraries-123';
  const emailA = `switch-a-${Date.now()}@example.test`,
    emailB = `switch-b-${Date.now()}@example.test`;
  created.push(emailA, emailB);
  for (const email of [emailA, emailB]) {
    const { error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error) throw error;
  }
  const a = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  const signedIn = await a.auth.signInWithPassword({ email: emailA, password });
  if (signedIn.error) throw signedIn.error;
  const source = `OL${Date.now()}W`;
  fixtureSources.push(source);
  const saved = await a.rpc('save_quote_with_book', {
    book: {
      source: 'open_library',
      source_id: source,
      title: 'A private collection',
      authors: ['A Reader'],
    },
    quote: { text: 'A private test passage' },
  });
  if (saved.error) throw saved.error;
  await page.goto('#/login');
  await page.getByLabel('Email address').fill(emailA);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'A private collection' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome back.' }),
  ).toBeVisible();
  await page.getByLabel('Email address').fill(emailB);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByText('Your first dog-eared is waiting.'),
  ).toBeVisible();
  await expect(page.locator('.library-quote-hero')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'A private collection' }),
  ).toHaveCount(0);
});

test('creates, reuses, renames and moves personal collections without book searches', async ({
  page,
}) => {
  const email = await signup(page);
  let bookRequests = 0;
  await page.route('https://openlibrary.org/**', (route) => {
    bookRequests++;
    return route.abort();
  });
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await page.getByLabel('Collection name').fill('Passing thoughts');
  await page.getByText('Customise collection', { exact: true }).click();
  const iconChoices = page.getByRole('group', {
    name: 'Collection icon',
    exact: true,
  });
  await expect(iconChoices.getByRole('button')).toHaveText('Layers');
  await iconChoices.getByRole('button').click();
  await expect(iconChoices.getByRole('radio')).toHaveCount(11);
  await checkA11y(page);
  await page.screenshot({
    path: `test-results/icon-dropdown-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
  await iconChoices.getByRole('radio', { name: 'Music', exact: true }).check();
  await expect(iconChoices.getByRole('button')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  for (const name of [
    'Background colour',
    'Icon colour',
    'Text colour',
    'Border colour',
  ]) {
    await expect(page.getByRole('group', { name, exact: true })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Use this collection' }).click();
  for (const name of [
    'Background colour',
    'Icon colour',
    'Text colour',
    'Border colour',
  ]) {
    await expect(page.getByRole('group', { name, exact: true })).toHaveCount(0);
  }
  await page
    .getByLabel('The words you want to keep')
    .fill('A small observation worth keeping.');
  await page.locator('.quote-details > summary').click();
  await page.getByLabel('Author or speaker').fill('A friend');
  await page
    .getByLabel('Source (optional)', { exact: true })
    .fill('A conversation');
  await page.getByLabel('Reference').fill('Yesterday');
  await page.getByLabel('A note to yourself').fill('A private reminder');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(page).toHaveURL(/#\/collections\//);
  await expect(page.locator('.collection-cover svg')).toHaveAttribute(
    'data-collection-icon',
    'music',
  );
  await expect(page.locator('.collection-cover')).toHaveCSS(
    'background-color',
    'rgb(245, 240, 230)',
  );
  await expect(page.locator('.collection-cover > span')).toHaveText(
    'Passing thoughts',
  );
  await expect(page.locator('.quote-credit')).toContainText('A friend');
  await checkA11y(page);
  await page.screenshot({
    path: `test-results/collection-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
  // Simulate a collection with previously saved custom colours. Hidden controls
  // must not reset them when the name/icon is edited or more quotes are added.
  const owner = createClient<Database>(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const collectionId = page.url().split('/collections/')[1];
  expect(
    (
      await owner.rpc('edit_collection', {
        collection_id: collectionId,
        collection_name: 'Passing thoughts',
        appearance: {
          background_colour: '#eee0d0',
          icon_colour: '#b8775e',
          text_colour: '#342a20',
          border_colour: '#96713d',
        },
      })
    ).error,
  ).toBeNull();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Edit collection' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit collection' }).click();
  let dialog = page.getByRole('alertdialog');
  await dialog.getByLabel('Collection name').fill('Little observations');
  await dialog.getByText('Customise collection', { exact: true }).click();
  await dialog
    .getByRole('group', { name: 'Collection icon', exact: true })
    .getByRole('button')
    .click();
  await dialog
    .getByRole('group', { name: 'Collection icon', exact: true })
    .getByRole('radio', { name: 'Star', exact: true })
    .check();
  for (const name of [
    'Background colour',
    'Icon colour',
    'Text colour',
    'Border colour',
  ]) {
    await expect(dialog.getByRole('group', { name, exact: true })).toHaveCount(
      0,
    );
  }
  await dialog.getByRole('button', { name: 'Save collection' }).click();
  await expect(
    page.getByRole('heading', { name: 'Little observations', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await page
    .getByRole('button', { name: /Choose Little observations/ })
    .click();
  await page
    .getByLabel('The words you want to keep')
    .fill('An original line with no attribution.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(page.locator('.quote-card')).toHaveCount(2);
  const first = page
    .locator('.quote-card')
    .filter({ hasText: 'A small observation worth keeping.' });
  await first.getByRole('link', { name: 'Move', exact: true }).click();
  dialog = page.locator('main');
  await dialog.getByRole('button', { name: 'Edit quote', exact: true }).click();
  await dialog.locator('.quote-details > summary').click();
  await expect(dialog.getByLabel('Author or speaker')).toHaveValue('A friend');
  await dialog
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await dialog
    .getByLabel('Collection name', { exact: true })
    .fill('Conversations');
  await dialog.getByText('Customise collection', { exact: true }).click();
  await dialog
    .getByRole('group', { name: 'Collection icon', exact: true })
    .getByRole('button')
    .click();
  await dialog
    .getByRole('group', { name: 'Collection icon', exact: true })
    .getByRole('radio', { name: 'TV', exact: true })
    .check();
  await checkA11y(page);
  await page.screenshot({
    path: `test-results/move-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
  await dialog.getByRole('button', { name: 'Use this collection' }).click();
  await dialog
    .getByRole('button', { name: 'Save and move', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Conversations', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.collection-cover svg')).toHaveAttribute(
    'data-collection-icon',
    'tv',
  );
  await expect(page.locator('.quote-card')).toContainText('A private reminder');
  await expect(page.locator('.quote-credit')).toContainText('A conversation');
  await page
    .locator('.quote-card')
    .getByRole('link', { name: 'Move', exact: true })
    .click();
  dialog = page.locator('main');
  await dialog.getByRole('button', { name: 'Edit quote', exact: true }).click();
  await dialog.locator('.quote-details > summary').click();
  await dialog
    .getByRole('button', { name: /^Choose Little observations/ })
    .click();
  await dialog.getByLabel('Author or speaker').fill('');
  await dialog.getByLabel('Source (optional)', { exact: true }).fill('');
  await dialog
    .getByRole('button', { name: 'Save and move', exact: true })
    .click();
  await expect(page.locator('.quote-card')).toHaveCount(2);
  await expect(page.locator('.quote-credit')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.collection-cover')).toHaveCSS(
    'background-color',
    'rgb(238, 224, 208)',
  );
  await expect(page.locator('.collection-cover')).toHaveCSS(
    'color',
    'rgb(52, 42, 32)',
  );
  await expect(page.locator('.collection-cover')).toHaveCSS(
    'border-left-color',
    'rgb(150, 113, 61)',
  );
  await expect(page.locator('.collection-cover svg')).toHaveAttribute(
    'data-collection-icon',
    'star',
  );
  await expect(page.locator('.collection-cover svg')).toHaveCSS(
    'color',
    'rgb(184, 119, 94)',
  );
  await expect(page.locator('.collection-cover > span')).toHaveText(
    'Little observations',
  );
  await expect(page.locator('.quote-card')).toHaveCount(2);
  await checkA11y(page);
  await page
    .getByRole('link', { name: 'Library', exact: true })
    .first()
    .click();
  await expect(page.locator('.book-card')).toHaveCount(2);
  const observations = page
    .locator('.book-card')
    .filter({ hasText: 'Little observations' });
  await expect(observations).toContainText('Little observations');
  await observations.click();
  await page.getByRole('button', { name: 'Edit collection' }).click();
  dialog = page.getByRole('alertdialog');
  const longName =
    'Little observations and other memorable words gathered from everyday conversations';
  await dialog.getByLabel('Collection name').fill(longName);
  await dialog.getByRole('button', { name: 'Save collection' }).click();
  await expect(dialog).not.toBeVisible();
  const thumbnailName = page.locator('.collection-cover > span');
  await expect(thumbnailName).toHaveText(longName);
  expect(
    await thumbnailName.evaluate((node) => node.scrollWidth > node.clientWidth),
  ).toBe(true);
  await expect(
    page.getByRole('heading', { name: longName, exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: `test-results/collection-colours-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
  expect(bookRequests).toBe(0);
});

test('moving between books and collections retains original attribution and quote identity', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient<Database>(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const ids = [`OL${Date.now()}91W`, `OL${Date.now()}92W`];
  fixtureSources.push(...ids);
  const saved = await owner.rpc('save_quote_with_book_result', {
    book: {
      source: 'open_library',
      source_id: ids[0],
      title: 'Original source',
      authors: ['Original writer'],
      published_date: '1994',
    },
    quote: {
      text: 'The original words.',
      note: 'A private detail',
      page_number: '42',
    },
  });
  const other = await owner.rpc('save_quote_with_book_result', {
    book: {
      source: 'open_library',
      source_id: ids[1],
      title: 'Another book',
      authors: ['Another writer'],
    },
    quote: { text: 'Already in the destination.' },
  });
  expect(saved.error).toBeNull();
  expect(other.error).toBeNull();
  const original = saved.data![0].quote_record as {
    id: string;
    created_at: string;
  };
  const association = saved.data![0].library_entry as { id: string };
  await page.goto(`#/books/${association.id}`);
  await page
    .locator('.quote-card')
    .getByRole('link', { name: 'Move', exact: true })
    .click();
  let dialog = page.locator('main');
  await dialog.getByRole('button', { name: 'Edit quote', exact: true }).click();
  await dialog.locator('.quote-details > summary').click();
  await expect(dialog.getByLabel('Author or speaker')).toHaveValue(
    'Original writer',
  );
  await expect(
    dialog.getByLabel('Source (optional)', { exact: true }),
  ).toHaveValue('Original source');
  await dialog
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await dialog
    .getByLabel('Collection name', { exact: true })
    .fill('Collected lines');
  await dialog.getByRole('button', { name: 'Use this collection' }).click();
  await dialog
    .getByRole('button', { name: 'Save and move', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Collected lines', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.quote-credit')).toContainText('Original source');
  await page
    .locator('.quote-card')
    .getByRole('link', { name: 'Move', exact: true })
    .click();
  dialog = page.locator('main');
  await dialog.getByRole('button', { name: /^Choose Another book/ }).click();
  await dialog
    .getByRole('button', { name: 'Save and move', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Another book', exact: true }),
  ).toBeVisible();
  const moved = page
    .locator('.quote-card')
    .filter({ hasText: 'The original words.' });
  await expect(moved.locator('.quote-credit')).toContainText('Original writer');
  await expect(moved.locator('.quote-credit')).toContainText('Original source');
  await expect(moved).toContainText('A private detail');
  const record = await owner
    .from('quotes')
    .select('*')
    .eq('id', original.id)
    .single();
  expect(record.error).toBeNull();
  expect(record.data).toMatchObject({
    id: original.id,
    created_at: original.created_at,
    credit_year: '1994',
    page_number: '42',
    note: 'A private detail',
  });
  await page
    .getByRole('link', { name: 'Library', exact: true })
    .first()
    .click();
  await expect(page.locator('.book-card')).toHaveCount(3);
  await expect(
    page.locator('.book-card').filter({ hasText: 'Another book' }),
  ).toContainText('Another book');
});

// Retained for a future Google discovery trial; production UI currently exposes only Open Library.
test.skip('switches catalogues and saves Google Books while retaining Open Library and library reuse', async ({
  page,
}) => {
  await signup(page);
  const sourceId = `google_browser_${Date.now()}`;
  fixtureSources.push(sourceId);
  let googleReads = 0,
    openReads = 0,
    releaseGoogle!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGoogle = resolve;
  });
  await page.route('https://openlibrary.org/search.json?*', (route) => {
    openReads++;
    return route.fulfill({
      json: {
        docs: [
          {
            key: '/works/OL123W',
            title: 'An Open Library result',
            author_name: ['Open Writer'],
          },
        ],
      },
    });
  });
  await page.route(
    'https://www.googleapis.com/books/v1/volumes?*',
    async (route) => {
      googleReads++;
      expect(new URL(route.request().url()).searchParams.get('key')).toBe(
        'browser-test-key-not-a-real-credential',
      );
      expect(route.request().headers()['x-goog-api-key']).toBeUndefined();
      if (googleReads === 1) {
        await gate;
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded for Queries per day',
              details: [
                {
                  metadata: {
                    quota_limit_value: '0',
                    quota_unit: '1/d/{project}',
                    quota_limit: 'defaultPerDayPerProject',
                  },
                },
              ],
            },
          },
        });
      }
      return route.fulfill({
        json: {
          items: [
            {
              id: sourceId,
              volumeInfo: {
                title: 'A Google Books trial',
                authors: ['Google Writer'],
                description: '<p>A Google description.</p>',
                publishedDate: '2022-04-01',
                industryIdentifiers: [
                  { type: 'ISBN_13', identifier: '9781234567890' },
                ],
              },
            },
          ],
        },
      });
    },
  );
  try {
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    const search = page.getByRole('combobox', { name: 'Find a book' });
    await search.fill('A Google Books trial');
    await expect(
      page.getByRole('option', { name: /An Open Library result/ }),
    ).toBeVisible();
    await page.getByLabel('Book catalogue').selectOption('google_books');
    await expect(
      page.getByRole('option', { name: /An Open Library result/ }),
    ).toHaveCount(0);
    await expect(search).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('status')).toContainText(
      'Searching Google Books',
    );
    releaseGoogle();
    await expect(page.getByRole('alert')).toContainText(
      'Google Books has no daily search allowance',
    );
    await page.getByRole('button', { name: 'Retry search' }).click();
    await expect(
      page.getByRole('grid', { name: 'Google Books search results' }),
    ).toBeVisible();
    await expect(
      page.getByRole('grid').locator('.placeholder > span'),
    ).not.toBeVisible();
    await expect(
      page.getByRole('link', {
        name: 'View A Google Books trial on Google Books',
      }),
    ).toHaveAttribute('href', `https://books.google.com/books?id=${sourceId}`);
    await expect(page.getByAltText('Powered by Google')).toBeVisible();
    await checkA11y(page);
    await expect
      .poll(() =>
        page
          .getByAltText('Powered by Google')
          .evaluate((node) => (node as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await page.screenshot({
      path: `test-results/google-search-${page.viewportSize()!.width}.png`,
      fullPage: true,
    });
    await search.focus();
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'A Google Books trial' }),
    ).toBeVisible();
    await expect(
      page.getByText('A Google description.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'View on Google Books' }),
    ).toBeVisible();
    await page
      .getByLabel('The words you want to keep')
      .fill('Saved through Google Books.');
    await page.getByRole('button', { name: 'Keep this quote' }).click();
    await expect(page).toHaveURL(/#\/books\//);
    await expect(page.locator('.quote-card')).toContainText(
      'Saved through Google Books.',
    );
    const catalogue = await admin
      .from('books')
      .select('source,source_id,title,isbn_13,description')
      .eq('source_id', sourceId)
      .single();
    expect(catalogue.error).toBeNull();
    expect(catalogue.data).toMatchObject({
      source: 'google_books',
      source_id: sourceId,
      title: 'A Google Books trial',
      isbn_13: '9781234567890',
      description: 'A Google description.',
    });
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await page
      .getByRole('button', { name: /Choose A Google Books trial/ })
      .click();
    await page
      .getByLabel('The words you want to keep')
      .fill('Reused without an external search.');
    await page.getByRole('button', { name: 'Keep this quote' }).click();
    await expect(page.locator('.quote-card')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('.quote-card')).toHaveCount(2);
    await checkA11y(page);
    expect(googleReads).toBe(2);
    expect(openReads).toBe(1);
  } finally {
    releaseGoogle();
  }
});

test.skip('retries Google backend failures while showing progress and offers an explicit Open Library fallback', async ({
  page,
}) => {
  await signup(page);
  const attempts: Record<string, number[]> = {};
  let openReads = 0;
  await page.route('https://www.googleapis.com/books/v1/volumes?*', (route) => {
    const term = new URL(route.request().url()).searchParams.get('q')!;
    (attempts[term] ||= []).push(Date.now());
    if (term === 'retry success' && attempts[term].length === 3)
      return route.fulfill({
        json: {
          items: [
            {
              id: 'retry_success',
              volumeInfo: {
                title: 'Recovered Google result',
                authors: ['A Writer'],
              },
            },
          ],
        },
      });
    return route.fulfill({
      status: 503,
      json: { error: { code: 503, errors: [{ reason: 'backendFailed' }] } },
    });
  });
  await page.route('https://openlibrary.org/search.json?*', (route) => {
    openReads++;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe(
      'still unavailable',
    );
    return route.fulfill({
      json: {
        docs: [{ key: '/works/OL123W', title: 'Open Library fallback result' }],
      },
    });
  });
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await page.getByLabel('Book catalogue').selectOption('google_books');
  const search = page.getByRole('combobox', { name: 'Find a book' });
  await search.fill('retry success');
  await expect
    .poll(() => attempts['retry success']?.length || 0)
    .toBeGreaterThanOrEqual(1);
  await expect(search).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('status')).toContainText(
    'Searching Google Books',
  );
  await expect(page.locator('.search .spinner')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Recovered Google result/ }),
  ).toBeVisible({ timeout: 10000 });
  expect(attempts['retry success']).toHaveLength(3);
  expect(
    attempts['retry success'][1] - attempts['retry success'][0],
  ).toBeGreaterThanOrEqual(500);
  expect(
    attempts['retry success'][2] - attempts['retry success'][1],
  ).toBeGreaterThanOrEqual(1000);
  await search.fill('still unavailable');
  await expect(page.getByRole('alert')).toContainText(
    'Google Books is unavailable',
    { timeout: 10000 },
  );
  expect(attempts['still unavailable']).toHaveLength(3);
  expect(openReads).toBe(0);
  await checkA11y(page);
  await page
    .getByRole('button', { name: 'Search Open Library instead' })
    .click();
  await expect(page.getByLabel('Book catalogue')).toHaveValue('open_library');
  await expect(search).toHaveValue('still unavailable');
  await expect(
    page.getByRole('option', { name: /Open Library fallback result/ }),
  ).toBeVisible();
  expect(openReads).toBe(1);
  expect(attempts['still unavailable']).toHaveLength(3);
});

test('collection layouts fit review viewports and preserve drafts and visible dialog actions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await signup(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  const longName = 'W'.repeat(120);
  await page.getByLabel('Collection name').fill(longName);
  await page.getByRole('button', { name: 'Use this collection' }).click();
  const writing = page.getByLabel('The words you want to keep');
  await expect(writing).toBeFocused();
  const writingBox = await writing.boundingBox();
  expect(writingBox!.y).toBeGreaterThanOrEqual(0);
  expect(writingBox!.y + writingBox!.height).toBeLessThanOrEqual(568);
  await expect(page.locator('.collection-customise')).not.toHaveAttribute(
    'open',
    '',
  );
  await writing.fill('A line for the responsive collection review.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(page).toHaveURL(/#\/collections\//);
  const noOverflow = async () => {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  };
  const footerVisible = async () => {
    const footer = await page.locator('.dialog-footer').boundingBox();
    expect(footer!.y).toBeGreaterThanOrEqual(0);
    expect(footer!.y + footer!.height).toBeLessThanOrEqual(
      page.viewportSize()!.height,
    );
  };
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await noOverflow();
    for (const control of await page
      .locator('nav a, nav .nav-sign-out, .quote-meta .actions button')
      .all()) {
      const box = await control.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    await page
      .getByRole('button', { name: 'Edit collection', exact: true })
      .click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByLabel('Collection name').fill('Unsaved draft');
    await dialog.getByText('Customise collection', { exact: true }).click();
    const icon = dialog.getByRole('button', {
      name: 'Collection icon: Layers',
      exact: true,
    });
    await icon.click();
    await footerVisible();
    await page.screenshot({
      path: `test-results/ui-review-dialog-${viewport.width}-${test.info().project.name}.png`,
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(icon).toBeFocused();
    await expect(icon).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog.getByLabel('Collection name')).toHaveValue(
      'Unsaved draft',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await page
      .getByRole('link', { name: 'Library', exact: true })
      .first()
      .click();
    await expect(page.locator('.book-card')).toContainText(longName);
    await noOverflow();
    await page.screenshot({
      path: `test-results/ui-review-library-${viewport.width}-${test.info().project.name}.png`,
      fullPage: true,
    });
    await page.locator('.book-card').click();
    await checkA11y(page);
    await page.screenshot({
      path: `test-results/ui-review-${viewport.width}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole('link', { name: 'Move', exact: true }).click();
  const move = page.locator('main');
  await move
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await move
    .getByLabel('Collection name', { exact: true })
    .fill('Another collection');
  await move.getByRole('button', { name: 'Use this collection' }).click();
  await move.getByRole('button', { name: 'Edit quote', exact: true }).click();
  if (
    !(await move.getByLabel('Source (optional)', { exact: true }).isVisible())
  )
    await move.locator('.quote-details > summary').click();
  await move.getByLabel('Source (optional)', { exact: true }).focus();
  const actions = await page.locator('.move-actions').boundingBox();
  expect(actions!.y).toBeGreaterThanOrEqual(0);
  expect(actions!.y + actions!.height).toBeLessThanOrEqual(568);
  await noOverflow();
  await checkA11y(page);
  await move.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Move this quote.' }),
  ).toHaveCount(0);
});

test('direct account changes discard private editor state and retained collection history', async ({
  page,
}) => {
  await signup(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Create a collection', exact: true })
    .click();
  await page
    .getByLabel('Collection name')
    .fill('Security review private collection A');
  await page.getByRole('button', { name: 'Use this collection' }).click();
  await page
    .getByLabel('The words you want to keep')
    .fill('A stored private quotation.');
  await page.getByRole('button', { name: 'Keep this quote' }).click();
  await expect(page).toHaveURL(/#\/collections\//);
  const collectionUrl = page.url();
  await page
    .locator('.page-heading')
    .getByRole('link', { name: 'Add words', exact: true })
    .click();
  await expect(page.getByLabel('The words you want to keep')).toBeVisible();
  expect(
    await page.evaluate(() => JSON.stringify(window.history.state)),
  ).not.toContain('Security review private collection A');
  await page
    .getByLabel('The words you want to keep')
    .fill('An unsaved private draft from A');
  const email = `direct-switch-${Date.now()}@example.test`,
    password = 'Separate-accounts-123';
  created.push(email);
  const account = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(account.error).toBeNull();
  const client = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  const login = await client.auth.signInWithPassword({ email, password });
  expect(login.error).toBeNull();
  await page.evaluate((session) => {
    const key = Object.keys(localStorage).find((name) =>
      /^sb-.+-auth-token$/.test(name),
    );
    if (!key) throw new Error('No local auth storage key');
    localStorage.setItem(key, JSON.stringify(session));
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: 'SIGNED_IN', session });
    channel.close();
  }, login.data.session);
  await expect(
    page.getByText('Security review private collection A', { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel('The words you want to keep')).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Create a collection', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Security review private collection A', { exact: true }),
  ).toHaveCount(0);
  await page.goto(collectionUrl);
  await expect(
    page.getByRole('heading', { name: 'Collection not found' }),
  ).toBeVisible();
  await expect(
    page.getByText('A stored private quotation.', { exact: true }),
  ).toHaveCount(0);
  await checkA11y(page);
});

test('cold detail-page code shows navigation feedback and idle preloads do not read private records', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const source = `OL${Date.now()}W`;
  fixtureSources.push(source);
  const book = await owner.rpc('save_quote_with_book_result', {
    book: {
      source: 'open_library',
      source_id: source,
      title: 'Cold book page',
      authors: ['A Writer'],
    },
    quote: { text: 'A cold book quotation.' },
  });
  expect(book.error).toBeNull();
  const collection = await owner.rpc('save_collection_quote', {
    collection_name: 'Cold collection page',
    quote: { text: 'A cold collection quotation.' },
  });
  expect(collection.error).toBeNull();
  let releaseBook!: () => void, releaseCollection!: () => void;
  const bookGate = new Promise<void>((resolve) => {
    releaseBook = resolve;
  });
  const collectionGate = new Promise<void>((resolve) => {
    releaseCollection = resolve;
  });
  const scripts = { book: 0, collection: 0 };
  const reads = { details: 0, quotes: 0 };
  await page.route('**/assets/BookPage-*.js', async (route) => {
    scripts.book++;
    await bookGate;
    await route.continue().catch(() => undefined);
  });
  await page.route('**/assets/CollectionPage-*.js', async (route) => {
    scripts.collection++;
    await collectionGate;
    await route.continue().catch(() => undefined);
  });
  await page.route('**/rest/v1/rpc/get_library_entry', async (route) => {
    reads.details++;
    await route.continue();
  });
  await page.route('**/rest/v1/quotes?*', async (route) => {
    reads.quotes++;
    await route.continue();
  });
  const opening = page
    .getByRole('status')
    .filter({ hasText: 'Opening this page…' });
  try {
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Your library.' }),
    ).toBeVisible();
    await expect(page.locator('.book-card')).toHaveCount(2);
    await expect.poll(() => scripts.book, { timeout: 10000 }).toBe(1);
    await expect.poll(() => scripts.collection, { timeout: 10000 }).toBe(1);
    // Background code warming does not fetch book records or quotations and
    // does not advertise an active navigation while the visitor stays put.
    expect(reads).toEqual({ details: 0, quotes: 0 });
    await expect(opening).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveCount(0);
    await page
      .locator('.book-card')
      .filter({ hasText: 'Cold book page' })
      .click();
    await expect(opening).toBeVisible();
    await expect(opening.locator('.spinner')).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Library', exact: true }),
    ).toBeVisible();
    await checkA11y(page);
    await page.screenshot({
      path: `test-results/cold-route-${test.info().project.name}.png`,
    });
    // Leaving the pending route must clear its spinner immediately; its late
    // module response must not replace the editor or redirect the user.
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Keep words.' }),
    ).toBeVisible();
    await expect(opening).toHaveCount(0);
    releaseBook();
    await expect(
      page.getByRole('heading', { name: 'Keep words.' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page
      .locator('.book-card')
      .filter({ hasText: 'Cold book page' })
      .click();
    await expect(
      page.getByText('A cold book quotation.', { exact: true }),
    ).toBeVisible();
    expect(scripts.book).toBe(1);
    expect(reads).toEqual({ details: 1, quotes: 1 });
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page
      .locator('.book-card')
      .filter({ hasText: 'Cold collection page' })
      .click();
    await expect(opening).toBeVisible();
    releaseCollection();
    await expect(
      page.getByText('A cold collection quotation.', { exact: true }),
    ).toBeVisible();
    await expect(opening).toHaveCount(0);
    expect(scripts.collection).toBe(1);
    await checkA11y(page);
  } finally {
    releaseBook();
    releaseCollection();
  }
});

test('already preloaded detail modules do not show a code spinner on their first navigation', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const source = `OL${Date.now()}W`;
  fixtureSources.push(source);
  expect(
    (
      await owner.rpc('save_quote_with_book_result', {
        book: {
          source: 'open_library',
          source_id: source,
          title: 'Preloaded book',
          authors: ['A Writer'],
        },
        quote: { text: 'A preloaded book quotation.' },
      })
    ).error,
  ).toBeNull();
  expect(
    (
      await owner.rpc('save_collection_quote', {
        collection_name: 'Preloaded collection',
        quote: { text: 'A preloaded collection quotation.' },
      })
    ).error,
  ).toBeNull();
  await page.reload();
  await expect(page.locator('.book-card')).toHaveCount(2);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            performance
              .getEntriesByType('resource')
              .filter((entry) =>
                /\/(BookPage|CollectionPage)-[^/]+\.js/.test(entry.name),
              ).length,
        ),
      { timeout: 10000 },
    )
    .toBe(2);
  // Wait for the modules' evaluation as well as their network responses. This
  // reproduces first use after the idle preload has already completed.
  await page.evaluate(async () => {
    const urls = performance
      .getEntriesByType('resource')
      .filter((entry) =>
        /\/(BookPage|CollectionPage)-[^/]+\.js/.test(entry.name),
      )
      .map((entry) => entry.name);
    await Promise.all(urls.map((url) => import(url)));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    (window as unknown as { codeSpinnerSeen: boolean }).codeSpinnerSeen = false;
    new MutationObserver(() => {
      if (
        [...document.querySelectorAll('.loading-indicator')].some(
          (node) =>
            node.textContent?.includes('Opening this page') &&
            node.getClientRects().length,
        )
      )
        (window as unknown as { codeSpinnerSeen: boolean }).codeSpinnerSeen =
          true;
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  });
  await page
    .locator('.book-card')
    .filter({ hasText: 'Preloaded book' })
    .click();
  await expect(
    page.getByText('A preloaded book quotation.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page
    .locator('.book-card')
    .filter({ hasText: 'Preloaded collection' })
    .click();
  await expect(
    page.getByText('A preloaded collection quotation.', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { codeSpinnerSeen: boolean }).codeSpinnerSeen,
    ),
  ).toBe(false);
});

test('design review layouts keep saved words prominent and long hero passages deliberate', async ({
  page,
}) => {
  const email = await signup(page);
  const owner = createClient(local.API_URL, local.ANON_KEY, {
    auth: { persistSession: false },
  });
  expect(
    (
      await owner.auth.signInWithPassword({
        email,
        password: 'Reading-words-123',
      })
    ).error,
  ).toBeNull();
  const headerStyle = () =>
    page.locator('.saved-entry').evaluate((header) => {
      const cover = header.firstElementChild!.getBoundingClientRect();
      const title = getComputedStyle(header.querySelector('h1')!);
      const details = getComputedStyle(
        header.querySelector('.entry-description')!,
      );
      const action = getComputedStyle(
        header.querySelector('.entry-actions > button')!,
      );
      return {
        width: cover.width,
        height: cover.height,
        titleSize: title.fontSize,
        titleWeight: title.fontWeight,
        detailsSize: details.fontSize,
        detailsColour: details.color,
        actionSize: action.fontSize,
        actionWeight: action.fontWeight,
        actionDecoration: action.textDecorationLine,
      };
    });
  const books: SavedQuote[] = [];
  for (const covered of [true, false]) {
    const source = `OL${Date.now()}${covered ? 31 : 32}W`;
    fixtureSources.push(source);
    const result = await owner.rpc('save_quote_with_book_result', {
      book: {
        source: 'open_library',
        source_id: source,
        title: covered ? 'Words for Everyday Life' : 'A Book Without a Cover',
        authors: ['A Review Writer'],
        published_date: '2024',
        description:
          'A description that should support the words, rather than take over the page. '.repeat(
            10,
          ),
        ...(covered
          ? { cover_url: 'https://covers.openlibrary.org/b/id/1-M.jpg' }
          : {}),
      },
      quote: { text: 'A line worth keeping.' },
    });
    expect(result.error).toBeNull();
    books.push(result.data[0]);
  }
  const collection = await owner.rpc('save_styled_collection_quote', {
    collection_name: 'Lines from Anywhere',
    appearance: { icon: 'music' },
    quote: { text: 'A thought of my own.' },
  });
  expect(collection.error).toBeNull();
  await page.route('https://covers.openlibrary.org/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="130" height="190"><rect width="130" height="190" fill="#203b35"/><text x="15" y="85" fill="#f5f0e6" font-size="18">Words</text></svg>',
    }),
  );
  let heroText = 'A'.repeat(10000);
  await page.route('**/rest/v1/rpc/get_random_library_item', (route) =>
    route.fulfill({
      json: {
        quote_id: books[0].quote_record.id,
        user_book_id: books[0].library_entry.id,
        entry_kind: 'book',
        entry_title: 'Words for Everyday Life',
        text: heroText,
        author: 'A Review Writer',
        book_title: 'Words for Everyday Life',
        published_year: '2024',
      },
    }),
  );
  await page.reload();
  const checkWidth = async () =>
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('#/library');
    const hero = page.locator('.library-quote-hero');
    await expect(
      hero.getByRole('button', { name: 'Read full quote' }),
    ).toBeVisible();
    expect(
      Array.from(await hero.locator('blockquote').innerText()).length,
    ).toBeLessThanOrEqual(160);
    expect((await hero.boundingBox())!.height).toBeLessThan(700);
    await checkWidth();
    await hero.getByRole('button', { name: 'Read full quote' }).click();
    expect(await hero.locator('blockquote').textContent()).toBe(heroText);
    await hero.getByRole('button', { name: 'Show less' }).click();
    for (const book of books) {
      await page.goto(`#/books/${book.library_entry.id}`);
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: book.library_entry.books.title,
        }),
      ).toBeVisible();
      const quotesHeading = page.getByRole('heading', {
        level: 2,
        name: 'Your words (1)',
      });
      await expect(quotesHeading).toBeVisible();
      if (viewport.width === 390)
        expect((await quotesHeading.boundingBox())!.y).toBeLessThan(650);
      await expect(page.locator('.description')).toHaveCount(0);
      await expect(
        page.getByText('About this book', { exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('link', { name: 'View on Open Library' }),
      ).toHaveCount(0);
      await expect(
        page
          .locator('.entry-identity .entry-actions')
          .getByRole('button', { name: 'Delete book', exact: true }),
      ).toBeVisible();
      await checkWidth();
    }
    const bookHeaderStyle = await headerStyle();
    await page.goto(`#/collections/${collection.data[0].library_entry.id}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Lines from Anywhere' }),
    ).toBeVisible();
    await expect(
      page
        .locator('.entry-actions')
        .getByRole('button', { name: 'Edit collection' }),
    ).toBeVisible();
    await expect(
      page
        .locator('.entry-identity .entry-actions')
        .getByRole('button', { name: 'Delete collection', exact: true }),
    ).toBeVisible();
    expect(await headerStyle()).toEqual(bookHeaderStyle);
    await page
      .locator('.page-heading')
      .getByRole('link', { name: 'Add words', exact: true })
      .click();
    await expect(page.getByLabel('The words you want to keep')).toBeVisible();
    await expect(page.getByLabel('Author or speaker')).not.toBeVisible();
    await page.getByText('Advanced', { exact: false }).click();
    await page.getByLabel('Author or speaker').fill('Draft attribution');
    await page.getByText('Advanced', { exact: false }).click();
    await page.getByText('Advanced', { exact: false }).click();
    await expect(page.getByLabel('Author or speaker')).toHaveValue(
      'Draft attribution',
    );
    await page.getByText('Advanced', { exact: false }).click();
    await checkWidth();
  }
  for (const text of [
    'A short line.',
    'First line.\nSecond line.\nThird line.\nFourth line.',
  ]) {
    heroText = text;
    await page.goto('#/library');
    await page.reload();
    const hero = page.locator('.library-quote-hero');
    if (text.includes('\n'))
      await expect(
        hero.getByRole('button', { name: 'Read full quote' }),
      ).toBeVisible();
    else {
      await expect(hero.locator('blockquote')).toHaveText(text);
      await expect(
        hero.getByRole('button', { name: 'Read full quote' }),
      ).toHaveCount(0);
    }
  }
  await checkA11y(page);
});

test('serves favicon, touch and manifest assets within the configured base path', async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto('');
  const base = new URL(baseURL!);
  await expect(
    page.locator('meta[name="apple-mobile-web-app-title"]'),
  ).toHaveAttribute('content', 'Dog-eared');
  const links = await page
    .locator(
      'head link[rel="icon"], head link[rel="apple-touch-icon"], head link[rel="manifest"]',
    )
    .evaluateAll((elements) =>
      elements.map((element) => ({
        rel: element.getAttribute('rel'),
        href: (element as HTMLLinkElement).href,
        type: element.getAttribute('type'),
      })),
    );
  expect(links.some((link) => link.type === 'image/svg+xml')).toBe(true);
  expect(links.some((link) => link.type === 'image/png')).toBe(true);
  expect(links.some((link) => link.type === 'image/x-icon')).toBe(true);
  for (const link of links) {
    expect(new URL(link.href).pathname.startsWith(base.pathname)).toBe(true);
    const response = await request.get(link.href);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).not.toContain('text/html');
    if (link.type === 'image/x-icon') {
      const body = await response.body();
      expect(body.readUInt16LE(0)).toBe(0);
      expect(body.readUInt16LE(2)).toBe(1);
      expect(body.readUInt16LE(4)).toBe(3);
    }
  }
  const manifestURL = links.find((link) => link.rel === 'manifest')!.href;
  const manifest = await (await request.get(manifestURL)).json();
  expect(manifest.name).toBe('Dog-eared');
  expect(new URL(manifest.start_url, manifestURL).href).toBe(base.href);
  expect(new URL(manifest.scope, manifestURL).href).toBe(base.href);
  expect(
    manifest.icons.some(
      (icon: { purpose: string }) => icon.purpose === 'maskable',
    ),
  ).toBe(true);
  const inspectIcon = (url: string, maskable = false) =>
    page.evaluate(
      async ({ url, maskable }) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
        let transparent = 0,
          outsideSafeArea = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] !== 255) transparent++;
          const x = ((i / 4) % canvas.width) + 0.5 - canvas.width / 2;
          const y = Math.floor(i / 4 / canvas.width) + 0.5 - canvas.height / 2;
          if (
            maskable &&
            Math.hypot(x, y) > canvas.width * 0.4 &&
            (data[i] !== 32 || data[i + 1] !== 59 || data[i + 2] !== 53)
          )
            outsideSafeArea++;
        }
        const corners = [
          0,
          canvas.width - 1,
          canvas.width * (canvas.height - 1),
          canvas.width * canvas.height - 1,
        ].map((pixel) => Array.from(data.slice(pixel * 4, pixel * 4 + 4)));
        return { transparent, outsideSafeArea, corners };
      },
      { url, maskable },
    );
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, manifestURL);
    expect(url.pathname.startsWith(base.pathname)).toBe(true);
    const response = await request.get(url.href);
    expect(response.status()).toBe(200);
    const body = await response.body();
    expect(body.subarray(1, 4).toString()).toBe('PNG');
    expect(`${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`).toBe(
      icon.sizes,
    );
    const pixels = await inspectIcon(url.href, icon.purpose === 'maskable');
    expect(pixels.transparent).toBe(0);
    expect(pixels.corners).toEqual(
      Array.from({ length: 4 }, () => [32, 59, 53, 255]),
    );
    expect(pixels.outsideSafeArea).toBe(0);
  }
  const touch = links.find((link) => link.rel === 'apple-touch-icon')!;
  const apple = await (await request.get(touch.href)).body();
  expect(apple.readUInt32BE(16)).toBe(180);
  expect(apple.readUInt32BE(20)).toBe(180);
  const applePixels = await inspectIcon(touch.href);
  expect(applePixels.transparent).toBe(0);
  expect(applePixels.corners).toEqual(
    Array.from({ length: 4 }, () => [32, 59, 53, 255]),
  );
});
