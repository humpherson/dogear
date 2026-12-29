# dog-eared.

Keep the words that stay with you. A personal, responsive book quotation library built with React, TypeScript, Vite, and Supabase. The frontend deploys as static files to GitHub Pages; it needs no application server.

## Running locally

### Start an existing checkout

Use this when the project has already been set up, including after stopping the Docker stack. Start **Docker Desktop** and wait until its engine is running, then run:

```sh
cd /Users/dan/dogear
nvm use
npm run db:start
npx supabase migration up --local
npm run dev -- --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/**. Leave this terminal running; Vite reloads the page as source files change. `db:start` starts the local Supabase Docker stack and restores its saved data. The migration command applies any pending local schema changes without resetting existing accounts, books, collections, quotes or definitions. If none are pending, it has nothing to apply.

If this is a new checkout, dependencies are missing or `.env.local` has not been configured, complete the first-time setup below first. After pulling dependency changes, run `npm ci` before starting Vite.

### First-time setup

Prerequisites: Node/npm using the version pinned in `.nvmrc` (currently 22.22.2), [nvm](https://github.com/nvm-sh/nvm) if using the commands below, and **Docker Desktop running**. The Supabase CLI is a pinned project dependency; no global installation is required. Initial container downloads can take several minutes and require sufficient disk space.

From the repository root (`/Users/dan/dogear` on this machine; adjust the path for another checkout):

```sh
cd /Users/dan/dogear
nvm install
nvm use
npm ci
npm run db:start
npx supabase migration up --local
```

Create `.env.local` from `.env.example` **only if `.env.local` does not already exist**. Keep existing local configuration when resuming development:

```sh
test -f .env.local || cp .env.example .env.local
npx supabase status
```

Edit `.env.local` to use the **local** API URL and public publishable key (or legacy **anon** key) reported by `supabase status`:

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_LOCAL_PUBLISHABLE_OR_ANON_KEY
VITE_BASE_PATH=/
```

Replace the placeholder with the actual public key. Do not use the secret/service-role key: all `VITE_*` values are public in the browser. `.env.local` is ignored by Git. Keep the URL and key paired to the same local stack; hosted accounts and data are separate from local accounts and data. Open Library book discovery and Free Dictionary API lookup need no API keys. The retained Google Books key is optional and is not needed to run the app.

Start Vite:

```sh
npm run dev -- --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/**. Without valid configuration, development shows setup instructions; a production build fails with an actionable error. Restart Vite after changing `.env.local`.

### Local services and signing in

| Service         | Local URL              | Purpose                                     |
| --------------- | ---------------------- | ------------------------------------------- |
| App             | http://127.0.0.1:5173/ | Frontend development server                 |
| Supabase API    | http://127.0.0.1:54321 | Local authentication and data API           |
| Supabase Studio | http://127.0.0.1:54323 | Inspect local database records and users    |
| Mailpit         | http://127.0.0.1:54324 | Read local confirmation and recovery emails |

Sign up in the app using an invented email such as `reader@example.test` and a password of at least eight characters. Open Mailpit and follow the confirmation link, then sign in. Local emails are captured in Mailpit rather than delivered externally. Existing local accounts remain available after stopping and restarting the stack; production sign-in details work locally only if you separately created that local account.

### Stop and restart

Stop Vite with **Ctrl+C** in its terminal. To stop the project's Supabase containers while preserving local data, run from the repository root:

```sh
npx supabase stop
```

Restart using **Start an existing checkout** above. Docker and Vite are separate processes: stopping one does not stop the other.

**Do not reset the database for normal startup.** `npm run db:reset` recreates the local database and reapplies migrations, deleting local accounts and saved content. Use it only when you intentionally want a clean local database. Do not run reset commands against a hosted project.

### Troubleshooting

- **Docker cannot connect / daemon not running:** open Docker Desktop, wait until it is ready, then retry `npm run db:start`. `docker ps` should be able to list containers.
- **First startup is slow:** allow container downloads and Supabase health checks to finish before opening the app. Use `npx supabase status` to inspect the running stack.
- **Port 5173 is already in use:** check `lsof -nP -iTCP:5173 -sTCP:LISTEN` and reuse or stop the existing dev server. The command above intentionally fails rather than silently choosing a different port; local authentication redirects are configured for 5173 (and test preview port 4173).
- **Setup screen, authentication failure or failed database reads:** check `.env.local` against `npx supabase status`, ensure it points to the local stack, apply pending migrations with `npx supabase migration up --local`, and restart Vite after environment changes.
- **Confirmation email not received:** look in local Mailpit, not your real email inbox. Use the account created in the local app.

## Commands and verification

| Command                                   | Purpose                                                               |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `npm run dev`                             | Vite development server                                               |
| `npm run build`                           | Strict TypeScript check and static output in `dist/`                  |
| `npm run preview`                         | Serve production output locally                                       |
| `npm run lint` / `npm run typecheck`      | Static checks                                                         |
| `npm run test -- --run`                   | Vitest, Testing Library, and MSW tests                                |
| `npm run test:db`                         | Local Supabase RLS, integrity, rollback, and concurrency tests        |
| `npm run test:e2e`                        | Production project-path Playwright tests with real local auth/storage |
| `TEST_BASE_PATH=/ npm run test:e2e`       | Repeat browser checks at the domain root                              |
| `npm run format` / `npm run format:check` | Prettier                                                              |
| `npm run db:types`                        | Regenerate database TypeScript types from the running local schema    |

Install the browser once with `npx playwright install chromium` (`--with-deps` on Linux). Start local Supabase and apply pending migrations before database/browser tests; reset only if you intentionally want to discard local development data. Neither suite requires hosted credentials. Database tests refuse non-local URLs. Browser tests build with the local public key, exercise both desktop/mobile Chromium, capture local auth emails, and mock external book APIs for reproducibility. Test users are removed afterward. Failure traces may contain test session data; they stay in ignored local output and are not uploaded by CI.

## Product behavior and architecture

### Extract words from a photo

New and existing quotes and definitions offer a **camera icon** inside the bottom-right corner of the quotation/Meaning field, labelled **Extract text from image**. The field reserves space beneath its text for this button. On mobile, two stacked full-width tiles let you choose a photo or use the camera. After selection, the tiles hide; use Clear in the dialog footer to clear the image and choose again. Select a passage with the touch/keyboard crop controls, then extract English text. An empty quotation/Meaning field is filled directly; otherwise choose Replace, Append or Discard. Review and edit the recognised words before saving. Applying OCR to a definition clears previous dictionary lookup attribution.

Photos stay in browser memory, are never uploaded or saved, and are discarded when the photo dialog closes. Only the reviewed text is persisted by the normal Save action. Cancellation, navigation and account changes terminate recognition. JPEG, PNG and WebP images up to 20 MiB and 32 megapixels are supported; export HEIC as JPEG first. Recognition favours clear printed English, and is not guaranteed for handwriting. PDFs are unsupported.

`npm run dev` and `npm run build` prepare local OCR assets automatically from lockfile-pinned npm dependencies (`npm run ocr:assets` runs this separately). Generated `public/ocr/` files are ignored by Git but included in static builds. Tesseract's worker, WebAssembly cores and English model are served from the app's own base path, without a runtime CDN or remote OCR API. The photo dialog and crop-control code preload while the editor is idle (except when Save-Data is enabled), or on camera-button hover, focus or touch. This does not start OCR or fetch its model. If the dialog code is still loading when opened, “Loading photo tools…” shows a reduced-motion-aware spinner and a Cancel action. The engine starts preparing when the photo dialog opens, overlapping startup with photo selection and cropping. The public English integer model is version-cached in IndexedDB to avoid downloading and decompressing it on every use. Only public model data is persisted there: photos and recognised words remain in memory. Prepared workers are bounded and cancelled on close; recognition attempts dispose of their worker to release private image memory. The initial download and engine setup still depend on network/device speed. It needs an initial asset download, not an image upload, and does not promise offline support. No additional credentials or database migrations are required.

- Loading feedback starts in the initial HTML, before JavaScript or authentication completes. Shared spinners label database reads, Open Library searches/descriptions, saves, deletes, and authentication actions. A small activity badge also covers background query refetches and mutations. Page navigation retains the app header/footer while its code loads; existing content stays visible during background reads. The book-search icon becomes a rotating spinner while a search is pending, with status text that remains visible after focus leaves the field. Indicators respect reduced motion and never imply completion before a request succeeds.
- Quote, collection, move and filter fields explicitly disable browser autocomplete; non-authentication forms also opt out. Descriptive field names distinguish searches and quote metadata from account details. Sign-in keeps `username`/`current-password` hints, signup/recovery use email/new-password hints as appropriate, and the retained profile display-name field uses `nickname`. These are browser hints, not a guarantee against a browser or password-manager extension overriding them; verify saved-profile behaviour in the affected Chrome profile after deploying.

- The sign-in, registration, and password-recovery screens are included in initial application code, so the header Sign in link opens without a separate page-code download.

- Signed-in navigation offers Library, Add words, Quick add, and Sign out. The organised creation controls use “Add words” with a leading plus icon, including mobile navigation, empty/populated libraries and book/collection details. Settings is hidden for now; existing settings URLs redirect to the library. Successful sign-out returns to the sign-in screen from any page.

- The signed-out homepage immediately displays one of three owner-supplied static quotations, chosen randomly once per visit. It makes no quote database request. Notes, page references and account details remain private. Saved quotes and credits are owner-only after applying the endpoint retirement migration described below.

- Add words is included in the initial application code so clicking it does not wait for an editor download. Library pages and the book picker share a 30-second, user-scoped cache to avoid redundant reads during navigation; confirmed quote mutations update it immediately.

- The top-bar Add words page lets users choose an existing library book, filter saved books by title/author, or search Open Library for a new one. The choices sit in a single-open accordion: library selection opens by default when books are available; new-book search opens for an empty library. Choosing a saved book uses stored metadata and does not call Open Library.
- Signed-in libraries show the library heading with Quick add and Add words first, followed by the book/collection grid, then a full-width personal quote/definition hero. Refresh selects another of that user’s quotes or definitions and avoids the current item when another is available. A single-quote library shows its quote with Refresh disabled; an empty library keeps its existing call to action. This owner-only RPC is separate from the static homepage entries and uses RLS plus `auth.uid()`.
- The library contains each book once. Selecting a search result writes nothing; saving the first quote/definition or explicitly choosing Add book creates the library association. Empty entries remain until explicitly deleted.
- Deleting the last saved item (quote or definition) removes the book from that user's library. Shared catalog metadata remains available and cannot be overwritten by later client submissions.
- Book discovery supports Open Library work IDs and optionally Google Books volume IDs. Both providers can create catalogue entries and receive more quotes, with separate identities and caches. Manual entry, sharing, analytics, offline sync, and social features are deferred.
- Quote text is limited to 10,000 characters; notes to 5,000; page/location references to 100. Client and database validation enforce these limits.
- `src/services/` owns Supabase operations and external response normalization. TanStack Query owns server state; private query keys include the user ID and are cleared when accounts change.
- SQL migrations in `supabase/migrations/` define RLS, relational ownership, profile provisioning, and the `save_quote_with_book` / `delete_quote` RPCs. Create/delete operations use a transaction lock per user and catalog book, preventing races around the last quote. Direct library writes and quote inserts/deletes are denied; only quote content fields can be updated directly by the owner.
- RPCs run with explicitly restricted privileges and derive the caller from `auth.uid()`. They validate bounded metadata and HTTPS cover URLs. Metadata originates from a public browser API and is not a publisher-verified catalog.
- React renders descriptions and quotations as text. Open Library descriptions are normalized without raw HTML rendering. Cover failures use a placeholder.

## Navigation performance and mutation results

Creation pages use a compact title row with a 44 px back arrow to the library and short supporting copy. Saved book pages omit the description disclosure and Open Library link, keeping the focus on saved words; book-selection descriptions remain available. Book/collection detail pages use tighter back-link and heading spacing; the library heading retains its existing layout.

Changing pages resets the viewport to the top, including browser Back/Forward navigation. Explicit editor focus and in-page selection scrolling remain available.

Library lists fetch compact book summaries rather than descriptions and ISBNs. Full metadata loads from Supabase only when opening or selecting a saved book; legacy Google records are supported and no Open Library call is needed for saved selections. Book views show cached summaries immediately while full details and quotes load independently. Fresh full details are reused for 60 seconds; library summaries, quote lists, and the personal hero use a 30-second freshness window. Private keys include the user ID and identity changes still clear caches.

The personal hero starts in parallel with the library read and retains its selection across short navigation trips. Refresh always requests another eligible personal quote. Book-card hover, focus, or touch preloads page code, book details, and quotes, with query deduplication and freshness checks. Library navigation also preloads its page code on intent. Cover images in grids/pickers use native lazy loading, asynchronous decoding, and explicit dimensions; the opened book’s main cover loads eagerly.

After sign-in, static Library, Book and Collection page modules preload during browser idle time (with a short timer fallback where idle callbacks are unavailable). Shared loaders retain the resolved component as well as the import promise, so a completed preload renders immediately without a first-use code spinner. This loads code only: it does not prefetch private records. Scheduled work is cancelled on sign-out/unmount and skipped when Save-Data is enabled. Existing hover/focus/touch data prefetching remains user-scoped.

Page loading boundaries reset for each destination and account, so a first-use module download shows “Opening this page…” immediately while the header stays usable. The request indicator continues to cover data reads and writes after code loads. Navigating away clears the page spinner; a late module cannot redirect the user back. Failed page loads show a Refresh app option while keeping navigation available. No artificial minimum spinner delay or server warm-up is introduced; Auth and Add words remain in the initial bundle.

Confirmed quote mutations update the affected caches immediately. Edits return canonical quote rows. Additive RPCs `save_quote_with_book_result` and `delete_quote_result` return canonical saved records or the remaining count while invoking the existing ownership-checked, transaction-locked functions. Reconciliation runs in the background and does not delay navigation or closing editors/dialogs. Complete confirmed quote lists and full book metadata are reused without an immediate redundant read.

**Before deploying this frontend to an existing hosted project**, apply pending migrations, including `202610240006_quote_results.sql`:

```sh
npx supabase db push --dry-run
npx supabase db push
```

For an existing local database use `npx supabase migration up --local`, then regenerate types with `npm run db:types`. No data reset is required. Original save/delete RPCs remain available for compatibility with older clients; existing RLS remains unchanged; the retired public quote sampler is removed by the later migration.

## Public homepage quotes

The signed-out homepage uses the three editorial entries in `src/content/homepageQuotes.ts`. A lazy component state initializer selects one entry at random on each mount, keeping its text, author, book and year together. The choice stays stable during the visit and may repeat on later visits. Rendering requires no Supabase quote request, loading state or API retry. The first two entries deliberately retain the identical text and different attributions supplied by the site owner. The “A little quip” card displays the full quotation without an internal scroll area.

Migration `202610250001_retire_public_quote_sampler.sql` removes the legacy security-definer `get_random_homepage_quote()` function and reloads the REST schema cache. Apply it to local and hosted Supabase to close the historical anonymous/authenticated projection of saved quotes; frontend deployment alone cannot revoke database access. The obsolete client service has been removed. Raw-table RLS and owner-only mutations remain unchanged, and the signed-in personal quote hero continues to use its authenticated, caller-scoped sampler. No saved quotes, credits, notes or library entries are deleted. Existing clients that request the retired endpoint receive an error instead of saved quotation text.

## Hosted Supabase setup

1. Create a Supabase project. Keep its secret/service-role key outside this repository and frontend configuration.
2. Authenticate the CLI, link the intended project, inspect migrations, and apply them deliberately:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push --dry-run
   npx supabase db push
   ```

3. Enable email/password authentication and email confirmation. Set the minimum password length to eight or more. Configure SMTP suitable for actual users; the hosted default email service is limited and is not a production delivery guarantee.
4. Set the Auth Site URL to the full deployed root, including any repository path and trailing slash: `https://OWNER.github.io/REPOSITORY/`.
5. Allow these exact redirect destinations (replace the sample deployment URL):

   ```text
   http://127.0.0.1:5173/?auth=callback
   http://127.0.0.1:5173/?auth=callback&flow=recovery
   http://localhost:5173/?auth=callback
   http://localhost:5173/?auth=callback&flow=recovery
   https://OWNER.github.io/REPOSITORY/?auth=callback
   https://OWNER.github.io/REPOSITORY/?auth=callback&flow=recovery
   ```

6. Keep the standard confirmation/recovery email templates using Supabase's verification link (`{{ .ConfirmationURL }}`). Auth redirects go to the static application root, never a physical `/auth/callback` path. The SDK consumes its token fragment before `HashRouter` starts; the app removes auth URL material and navigates to `#/auth/callback` or `#/update-password`.
7. Add the project's URL and publishable key to `.env.local` for a manual hosted check. Verify confirmation, recovery, refresh, and the entire quote lifecycle before calling hosted integration complete.

See [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords) and [browser implicit redirects](https://supabase.com/docs/guides/auth/sessions/implicit-flow).

## Open Library

Book discovery uses [Open Library](https://openlibrary.org/developers/api#usage), with no API key. Search uses `search.json` with its default relevance ordering (no newest-first sort), requests only title/author/year/cover/ID fields, and starts after three characters with a 300 ms debounce. Search and selected-work requests share a queue with at least 1.1 seconds between request starts per browser tab. Within the 12 most relevant returned matches, exact title matches rank first (ignoring case, punctuation, spacing and a leading “the”, “a” or “an”), even when they have no cover. Within exact-title and other-match groups, valid covers are preferred; ties retain Open Library relevance order. Publication year does not affect ranking, so classics are not displaced by newer adaptations. Books without covers remain selectable. This ranking adds no API requests; a cover ID does not guarantee the image will load. Search responses are cached for 30 minutes; descriptions for an hour. Requests cancel when stale, time out after 20 seconds, and honor `Retry-After` on throttled responses. Transient HTTP 408/429/500/502/503/504 and connection failures get at most three total attempts with exponential equal jitter (0.5–1 second, then 1–2 seconds), respecting request spacing and longer Retry-After values within the same 20-second deadline. Permanent errors are not retried. The queue spaces request starts without waiting for previous responses, so a slow obsolete lookup cannot block newer requests. TanStack retries remain disabled to avoid multiplying attempts; existing loading feedback stays active throughout. There are no background metadata crawls.

Descriptions are fetched once a result is selected using `/works/OL…W.json`. Both string and object descriptions are normalized to plain text. Missing descriptions do not prevent saving a quote. Covers use direct `covers.openlibrary.org` Cover ID URLs with `?default=false`, allowing broken/missing images to fall back to a placeholder. The UI links back to Open Library.

A library book represents an Open Library **work**, not a specific edition. Publication dates are first-publication years; no edition ISBN is inferred from a work's mixed editions. Existing Google Books records are preserved as separate legacy records, rather than being silently merged or relabeled. The additive migration `202610240002_open_library.sql` enables Open Library saves and retains quote saving for existing Google catalog records. Apply pending migrations on an existing local stack using `npx supabase migration up --local` (no reset is required), then run `npm run db:types` after schema changes.

Open Library's default metadata limit is one request/second. Our browser queue is per tab, not a global limit across tabs, devices, or shared IPs. Browsers control the User-Agent, so this static client does not claim the higher identified-client allowance or send a fake contact email. Open Library requests application registration and identification for frequent use; register the deployed application through its developer page. If usage grows, arrange an identified server-side gateway with a real contact address and shared caching/rate limiting before scaling. This implementation remains a static, low-volume, human-driven discovery client; it does not introduce a proxy or bulk ingestion.

Open Library requires no Google Books key or Google Cloud setup. The optional Google Books integration below needs a restricted browser key. Manual book entry remains deferred.

For an optional live check, run `node scripts/live-openlibrary-check.mjs` with the dev server on port 5173 and local Supabase running. This makes a small number of real Open Library requests, verifies search/selection/save/delete in Chromium, and removes its temporary account and newly created catalog fixture. It is deliberately excluded from CI to avoid repeated public-API traffic.

## GitHub Pages

1. Create/configure the Git remote and push this project to `main`.
2. Under **Settings → Pages**, choose **GitHub Actions** as the source. Ensure the `github-pages` environment permits deployment from `main`.
3. Under **Settings → Secrets and variables → Actions → Variables**, configure:

   ```text
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   VITE_BASE_PATH=/REPOSITORY/
   ```

   Use `/` for an account site or custom-domain root. Repository names are not hard-coded. Public frontend values belong in Variables, not secret configuration intended to hide them.

4. The workflow checks formatting, lint, types, unit tests, real local database tests, and desktop/mobile browser flows at root/project paths. It then builds with the hosted public configuration and deploys `dist/` using the official Pages actions. Pull requests verify without deploying.
5. For a custom domain, configure Pages DNS/domain settings, set `VITE_BASE_PATH=/`, and update Supabase's Site URL and exact redirect allowlist to that domain before redeploying. All page navigation stays after `#`, so direct refresh does not require server rewrite rules.

Hosted migrations are intentionally separate from frontend deployment. Apply compatible database changes before deploying a frontend that needs them. [GitHub Pages custom workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) describes the hosting configuration.

## Verification status

See `VERIFICATION.md` for the commands actually run, outcomes, and outstanding hosted checks. Local integration passing does not establish hosted SMTP, deployed-domain callbacks, or GitHub Actions execution.

## Collections

Choose **Create a collection** on Add words to keep words without a book. On Add words, a collection is created atomically with its first quote or definition; merely choosing a name does not save anything. The library’s Add book or collection card also lets you explicitly create an empty collection. Existing collections appear alongside books in the library and saved-entry picker. Names are private, trimmed, limited to 120 characters and unique per user without regard to case. Rename them from their detail page.

Collection quotes have optional **Author or speaker** and **Source** credits. Leaving these blank does not infer the user's identity. The homepage uses static editorial entries. Saved quote text, credits, collection names, notes, references and account details remain owner-only after the endpoint retirement migration. The private hero uses `book_title` as the legacy field name for a custom source.

Use **Move** on a quote or definition to open its dedicated page at `#/words/:itemId/move`. A compact preview shows the current location; **Edit quote** / **Edit definition** expands the shared editor, including photo/OCR, optional definition lookup and Advanced details. **Done editing** returns to the preview without saving. Advanced starts collapsed in the Move editor even when details already exist; saved values remain intact and validation reveals any invalid hidden field. Choose an existing library entry, find a new book or create a collection. Selection writes nothing. **Save and move** commits all edits and any new destination together, then opens that destination. Errors keep the draft and selection for retry. Cancel/back returns to the original entry, and leaving discards drafts without a warning. The separate Edit action remains for changes without moving.

Original attribution is preserved unless explicitly edited, and definitions never inherit a book author. Item type, identity and creation date stay unchanged. Empty source entries remain in the library. The mobile action bar stays visible while reviewing the form; keyboard focus and labels remain available.

Before deploying the Move page, apply `supabase/migrations/202612220002_move_library_item.sql`: review with `npx supabase db push --dry-run`, then run `npx supabase db push`. This additive migration retains legacy move RPCs and adds the atomic `move_library_item` endpoint. For local development, run `npx supabase migration up --local` and `npm run db:types`; never reset a hosted database. `npm run test:db` includes atomic move ownership, rollback, attribution, retention and concurrency checks.

Apply `supabase/migrations/202610240007_collections.sql` before deploying this frontend. For hosted Supabase, review pending changes with `npx supabase db push --dry-run`, then apply with `npx supabase db push`. Local development uses `npx supabase migration up --local`; no reset is required. `npm run test:db` includes book compatibility, collection ownership, concurrency, credit preservation and denial of access to the retired public projection.

Collection thumbnails show their names, with long names truncated to fit. Creation and **Edit collection** offer compact dropdowns containing 12 coordinated colour swatches for each of the background, icon, text and border, with a preview. Existing collections retain the paper/forest/gold defaults until changed. Colour choices belong to the private collection and never enter public quote attribution. Apply `202610240008_collection_colours.sql` before deploying the colour controls; it keeps previous collection RPCs compatible and validates six-digit hex colours in atomic save/edit/move wrappers.

Collections also have a **Collection icon** dropdown with the original Layers icon plus Music, TV, Book, Speech, Paw print, User, Grinning face, Slightly frowning face, Star and Brush. Choose an icon during creation or Edit collection; existing collections default to Layers. The choice is saved privately and uses the chosen icon colour throughout the library. Apply `202610240009_collection_icons.sql` before deploying the icon picker.

Background, icon, text and border colour controls are temporarily hidden across collection creation, editing and moves. The icon picker stays available. Existing colours, persistence, palette code and styling remain intact; `showColourControls` in `CollectionAppearanceFields.tsx` controls visibility.

## Optional Google Books comparison

**Currently hidden:** discovery uses Open Library only, even when a Google key is configured. Google client, retries, storage compatibility and UI code remain available for a future trial. `showGoogleBooksDiscovery` in `src/services/booksApi.ts` controls visibility; the setup below applies when re-enabled. Open Library needs no book API repository variables.

Open Library remains the default. Set `VITE_GOOGLE_BOOKS_API_KEY` in `.env.local` and restart Vite to show the **Book catalogue** selector in Find a new book. Select Google Books to try the same title/author search without removing Open Library. The selector is hidden when no key is configured. Switching providers clears old results and cancels the old request; cache entries are separate by provider. There is no automatic fallback or mixing of results, so failures stay attributable to the selected service.

```text
VITE_GOOGLE_BOOKS_API_KEY=YOUR_RESTRICTED_BROWSER_KEY
```

For GitHub Pages, add the same name under **Settings → Secrets and variables → Actions → Variables**, then redeploy. The workflow passes it into the build. This is a public browser key: a GitHub Secret would not hide it in the generated JavaScript. Restrict the key to **Books API** and HTTP referrers for `https://dogeard.co.uk` and `https://dogeard.co.uk/*`; add only the local origins/ports you actually use for development. Keep the real value out of committed files. Enable Books API in the Google Cloud project. See [Google's API key restrictions](https://docs.cloud.google.com/docs/authentication/api-keys) and [Books API usage](https://developers.google.com/books/docs/v1/using).

Google requests use `https://www.googleapis.com/books/v1/volumes`, a three-character minimum, the existing 300 ms debounce and provider-specific search caching. They request up to 12 books with only relevant metadata, use a 20-second timeout, send the key in the Books API documented `key` query parameter, and avoid the Open Library rate-limit queue. The generic `X-Goog-Api-Key` header is not used: accepting CORS preflight did not establish correct Books API quota attribution. Quota/key/restriction errors offer retry or switching back to Open Library. Google descriptions arrive in search metadata and are normalised to text, so selecting a result does not require another metadata request. Cover URLs are upgraded to HTTPS. Saved-library selection always uses stored metadata rather than calling either provider.

Google results include source links and the official attribution graphic, following [Google Books branding guidance](https://developers.google.com/books/branding). Open Library and Google results are kept separate. The same physical book can appear under two provider identities; no automatic merging or migration of saved quotes occurs. Open Library identifies works and Google identifies volumes, so metadata/results may differ.

Apply `202610240010_google_books_discovery.sql` to hosted Supabase before deploying this frontend (`npx supabase db push --dry-run`, then `npx supabase db push`). It removes the previous new-Google-entry restriction while retaining metadata validation, caller ownership, shared locks and canonical immutable catalogue records. No new database credentials are required.

To compare live performance, use the same title/author in each catalogue. Compare both search response and selection-to-ready time; Google already includes a description while Open Library fetches it after selection. Fresh searches and cached searches are different measurements: use fresh sessions for cold comparisons and repeat each several times. The local automated checks use fixture responses and a fake test key; they do not establish which public API is faster with your actual key or network.

If Google returns HTTP 503 or 429 with a zero daily allowance, first verify request attribution: the request must include your configured `key` query parameter, and the consumer project in the error should match your Cloud project. A controlled local check showed that an anonymous request returned consumer project `624717413613` with zero quota, while the same configured browser key sent using the documented parameter returned HTTP 200. Do not infer your own project quota from the anonymous consumer error. If the error does refer to your project, inspect **APIs & Services → Books API → Quotas & System Limits → Queries per day**, check overrides, and request an adjustment only if your granted quota needs changing. Follow [Google's quota management instructions](https://docs.cloud.google.com/docs/quotas/view-manage). The app handles quota errors inside 503 responses and keeps Open Library available.

During diagnosis, one minimal ISBN request with the documented key parameter returned HTTP 200, while keyword searches returned Google `503 backendFailed` even without optional field filtering and from the local browser origin. This does not establish live keyword-search availability or improved performance. If your console shows remaining quota, a zero-quota response for an anonymous consumer is not evidence that you need to raise your project limits.

Google searches make at most **three total attempts** for transient HTTP 408/500/502/503/504 responses and connection failures. Delays use exponential backoff with equal jitter (0.5–1 second, then 1–2 seconds), honour a longer `Retry-After`, and remain within a 20-second overall deadline. Changing query/provider, leaving the screen or cancelling the query stops pending requests and backoff timers. Quota errors (including a 429 inside an HTTP 503) and key/permission errors fail immediately. TanStack Query retries stay disabled for discovery so retry layers do not multiply. Loading feedback remains active through the attempts. After failure, **Search Open Library instead** keeps the search text and explicitly switches providers; results are never silently mixed. Open Library's request-spacing rules are unchanged.

## Responsive collection editing

Library cards use shrinkable grid tracks and clamp long titles to three lines; detail screens wrap the full name. Mobile navigation and quote actions have targets of at least 44×44 px, with Delete separated from Edit and Move. Collection appearance is optional under “Customise collection”, while the colour controls remain hidden and saved colours are preserved. After selecting a collection, the quotation field receives focus and scrolls into view; its summary is compact on mobile. Existing metadata remains available for optional changes without repeating the initial setup step.

Edit collection and Move quote keep their actions outside the scrolling form body. Edit previews are compact. Escape closes an open icon chooser and returns focus to its trigger without discarding the dialog draft; a subsequent Escape dismisses the dialog. Browser regression checks cover 320×568, 390×844, 768×1024 and 1440×900. Real iOS/Android keyboard and screen-reader checks are still required; Chromium viewport emulation does not establish their behaviour. Palette contrast changes from UI review section 6 are deferred.

## Security review

See [the 25 October 2026 security review](spec/SECURITY-REVIEW.md) for local/live access checks, scope, a fixed account-switch/history disclosure, and remaining hardening recommendations. Private route state resets when the authenticated user changes. Incoming editor selections must belong to the current account; new collection navigation stores only owner/collection IDs and retrieves metadata through user-scoped RLS-protected queries. Shared bibliographic catalogue data remains readable to authenticated users, while personal library membership, quotations, notes and collection names are owner-only. Deploy the frontend to deliver the account-switch fix.

Book descriptions wrap without internal scrolling on both Add words and book detail screens, displaying at most 320 characters including a trailing `...` when truncated. Full descriptions remain stored. The Add words screen hides the Open Library source link and the privacy hint; book detail source links and edit-form guidance remain available.

## Favicons and home-screen icons

The HTML head declares an SVG favicon, PNG desktop icons, a classic ICO, an Apple touch icon/title and `site.webmanifest`. Browser favicons use a circular `#203b35` background with white logo paths and transparent corners. Home-screen icons fill the entire square with opaque forest, allowing the operating system to apply its own shape without corner artefacts: iOS uses the 180 px PNG Apple touch icon, and Android uses 192/512 px standard icons plus a separately padded 512 px maskable variant. Manifest and Apple touch icon URLs are versioned to refresh cached artwork; manifest identity, launch URL and scope remain unchanged. The manifest also supplies the Dog-eared name and launch colours. After deploying updated icons, remove and reinstall an existing Android or iOS home-screen app if it still shows the old artwork; physical-device validation remains separate from browser checks.

All HTML icon URLs use the Vite base path. Manifest icon URLs, launch URL, scope and identity are relative to the manifest location, so the same files support root domains and project sites. Regenerate the committed assets from `public/dog-eared-logo.svg` with `npm run icons:generate` after changing the logo. This uses the existing Playwright Chromium development dependency and needs its browser installed; it adds no image-conversion dependency.

## Design consistency

The document title is **Dog-eared — Keep the words that stay with you.** The shared **dog-eared.** wordmark uses a typographic hyphen (`&#8208;`) with small optical margins, including in the startup HTML before JavaScript loads. The supplied SVG at `public/dog-eared-logo.svg` appears beside the wordmark in the header, footer, setup and startup screens, with decorative image semantics and base-path-aware asset URLs. Its current shape, colour and stroke are preserved. A subtle SVG drop shadow adds depth, with canvas padding to avoid clipping. The paper/forest/gold/ink identity remains unchanged.

Saved book and collection pages use one shared header with matching cover sizes, type labels, title/supporting-text spacing and action rows. Delete book sits in the identity area alongside the corresponding collection edit/delete actions; all header actions use the same underlined styling and wrap on narrow screens. Both pages lead with the entry name. Saved book pages omit the description disclosure and Open Library link; book-selection previews retain their descriptions. New quotations can be saved directly; optional attribution, references and notes sit under **Advanced** or **Add details**. Existing metadata opens automatically when editing, remains intact when collapsed, and is revealed/focused if validation fails. The duplicate preselection panel is hidden on mobile.

Long personal hero quotations use a preview of up to 160 Unicode characters and three source lines, with **Read full quote / Show less** for the complete passage. Refresh resets expansion. Stored quotation text and the public homepage's full static quote are unchanged. Onboarding now introduces both books and collections. Supporting metadata uses a shared 13 px size, with common surface, border, spacing and radius tokens.

See [the design review](spec/DESIGN-REVIEW.md) for the original findings, implementation follow-up and screenshots. Physical phone/keyboard and assistive-technology checks remain separate from Chromium viewport emulation.

## Brand naming

The app brand is **dog-eared** (the wordmark uses a typographic hyphen). Visible copy, app/Apple metadata, SVG titles, generated icons, package and workflow display names use the new spelling. The source logo is `public/dog-eared-logo.svg`.

The configured live address remains `dogeard.co.uk`. Existing `/dogear/` repository paths, the local Supabase project ID, workflow concurrency group and password-recovery storage key retain their compatibility identifiers; these are not display names. Manifest identity and scope remain stable for existing installations.

## Quotes and definitions

Use **Add words** to choose a saved book/collection, find a new book or create a collection, then choose **Quote** (the default) or **Definition**. Definitions require a word or short phrase (up to 120 characters) and a meaning (up to 10,000 characters). Manual entry works in any language. Quote and definition drafts stay separate while switching type or parent; leaving the editor or switching account clears them.

**Find meaning** performs an explicit English lookup using Free Dictionary API. Only the entered term is sent to the provider; no account, library, notes or existing meaning is sent. Lookup is optional, cancellable, cached in memory per account and term for ten minutes, and has a bounded retry for transient errors. Suggested meanings use best-effort UK spelling conversion for common US variants (for example colour, behaviour and organise), with a curated whole-word map. This is not a guaranteed EN-GB dataset; ambiguous words are left alone. Manual text, lookup terms, existing saved items and source/licence URLs are unchanged. Choose a meaning explicitly before replacing the editor text. Saved dictionary suggestions retain source and licence attribution even after editing; a book association records where a word was encountered, not authorship of its meaning. No API key or new repository variable is needed.

Book and collection pages mix both item types newest first, with **All / Quotes / Definitions** and text filters. Definitions show a prominent term and plain meaning; quotes retain quotation styling. Library counts distinguish quotes and definitions. Both types support edit, move and delete, and can appear in the owner-only library hero. An item's type cannot change after saving. A parent disappears only when its last item of either type is deleted. Public homepage quotes remain static.

The editor's canonical route is `/#/words/new`; `/#/quotes/new` remains a compatible alias. The physical `quotes` table and established RPC names remain for compatibility, with additive `item_type`, `term` and `lookup_attribution` fields. Older quote clients continue to work. Private data remains owner-only behind authentication, RLS and validated RPCs.

**Before deploying this frontend**, apply `supabase/migrations/202610260001_definitions.sql` to the intended hosted Supabase project (after earlier pending migrations). Inspect `npx supabase migration list` and `npx supabase db push --dry-run`, then apply with `npx supabase db push`. This implementation applied the migration locally only; no hosted database was changed. Local updates use `npx supabase migration up --local` without a reset, followed by `npm run db:types`.

## Quick add and independent library entries

**Quick add** in navigation and the library heading opens `/words/quick` immediately, without selecting a parent or loading the library first. Choose Quote or Definition, type or use the camera/OCR button, then **Save**. A private collection initially named **Unsorted** is created on the first successful quick save. An existing owned collection with that name is reused. You can rename it; future quick saves keep using its ID. Successful saves open that collection for review and organisation with the existing Move action. Failed saves retain the draft. Drafts and photos stay in memory and clear on exit/account change.

The first card in the signed-in library grid is **Add book or collection** (`/library/new`). Search and select a book, then explicitly choose **Add book**, or name a collection and choose **Add collection**. No placeholder quotation is created. Repeated additions reuse the owned entry without changing existing catalogue metadata or collection appearance. The public homepage is unchanged.

All books and collections, including existing entries, now remain when their last quote/definition is moved or deleted. Empty entries show zero words and remain available as Move destinations. **Delete book** / **Delete collection** on detail pages requires explicit confirmation that the entry and all its saved items will be permanently deleted. Deleting a book never removes shared catalogue metadata or another user’s library. Deleting the Quick add destination is permitted; the next quick save creates/reuses Unsorted again. Libraries with only empty entries omit the quotation hero.

Before deploying this frontend, apply `supabase/migrations/202612220001_quick_add_library_entries.sql` to the intended hosted Supabase project. Review with `npx supabase db push --dry-run`, then apply with `npx supabase db push`. Local development uses `npx supabase migration up --local` without resetting data, then `npm run db:types`. This change applies locally only; no hosted database has been modified. Deploy the matching frontend after migration because older clients still assume last-item removal navigates away. `npm run test:db` includes Quick add, empty creation, ownership, immutable catalogue, explicit deletion and concurrency checks.
