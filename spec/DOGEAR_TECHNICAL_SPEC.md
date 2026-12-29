# Dog-eared — Technical Specification

**Status:** Implementation-ready specification  
**Phase:** 1 — Application foundation and functional vertical slice  
**App name:** Dog-eared

**Tagline:** Keep the words that stay with you.

## 1. Objective

Build a responsive, accessible web application with private notes/account data and a static editorial homepage quote in which authenticated users can search for books, select a book, save multiple quotations against it, and browse their personal library. A book enters a user's library when their first item is saved or they explicitly add the book without an item. The application must build as static assets and deploy to GitHub Pages. Supabase supplies authentication and persistent storage; no custom always-on backend is permitted.

**Implementation principle:** Deliver a working vertical slice, not just mocked pages. Where third-party credentials are absent, provide an explicit setup state and documented local instructions; never pretend persistence or authentication works.

## 2. Scope

### In scope for Phase 1

- React application scaffold, routing, design system, responsive layouts, accessible UI components.
- Supabase email/password sign-up, sign-in, sign-out, email verification handling, password reset, and session persistence.
- Database migrations and RLS policies for profiles, books, user_books, quotes, and retirement of the historical public homepage quote projection.
- Open Library title/author search with debounced autocomplete, cover thumbnails, author and date metadata, description fetched after selection, and result selection.
- Save, view, edit, and delete quotes; optional page number and private note.
- Personal library displaying each saved book once with quote count.
- Book detail page listing quotes belonging to the signed-in user.
- Loading, error, empty, and unauthenticated states.
- Basic unit/integration tests, lint, formatting, CI, GitHub Pages workflow, and setup documentation.

### Explicitly out of scope

- Public profiles, social feeds, public quote-sharing links beyond random homepage sampling, payments, teams, mobile native apps, AI features, bulk imports, advanced tags, offline sync. Browser-only OCR is supported by the extension below.
- A self-hosted server or server-side rendering.
- Full-text quote search beyond a simple client-side filter in the user's loaded data.

## 3. Technology decisions

| Area                   | Choice                                                                        |
| ---------------------- | ----------------------------------------------------------------------------- |
| Runtime                | Current maintained Node.js LTS for development/build only                     |
| Frontend               | React + TypeScript (strict mode)                                              |
| Bundler                | Vite                                                                          |
| Styling                | Tailwind CSS v4                                                               |
| Components             | shadcn/ui primitives where useful; Radix-based accessibility                  |
| Routing                | React Router with HashRouter for GitHub Pages                                 |
| Forms                  | React Hook Form + Zod                                                         |
| Server-state           | TanStack Query                                                                |
| Icons                  | lucide-react                                                                  |
| Authentication and DB  | Supabase Auth + PostgreSQL + supabase-js                                      |
| Book metadata          | Open Library APIs; optional Google Books API                                  |
| Tests                  | Vitest + React Testing Library + MSW; Playwright for smoke tests if practical |
| Formatting and linting | Prettier + ESLint with TypeScript/React rules                                 |
| Hosting                | GitHub Pages via GitHub Actions                                               |

Use current compatible stable package versions at implementation time; commit the lockfile. Avoid adding unnecessary state management, a backend framework, or an ORM.

## 4. Brand and design system

**Name:** Dog-eared; **wordmark:** `dog-eared.`

**Tagline:** Keep the words that stay with you.

Initial palette:

- Forest: `#203B35` — primary brand color
- Paper: `#F5F0E6` — warm light background
- Antique gold: `#C5A477` — restrained accent
- Ink: `#342F2A` — text

Design direction: warm, literary, calm, modern. Responsive mobile-first layout. Use generous spacing, legible typography, understated cards, visible focus indicators, sufficient contrast, and accessible forms. Prefer a system sans-serif for UI and optionally a freely available serif for editorial headings. Do not embed licensed font files. Implement theme tokens with CSS custom properties and Tailwind utilities. Respect reduced-motion preferences.

## 5. Routes

Use `HashRouter` so direct navigation and refresh work on GitHub Pages project sites.

| Route                  | Access           | Purpose                                                |
| ---------------------- | ---------------- | ------------------------------------------------------ |
| `/#/`                  | Public           | Landing page; redirect signed-in users to library      |
| `/#/login`             | Public           | Login                                                  |
| `/#/signup`            | Public           | Registration                                           |
| `/#/reset-password`    | Public           | Request password reset                                 |
| `/#/update-password`   | Recovery session | Set new password                                       |
| `/#/auth/callback`     | Public           | Process authentication redirects/errors                |
| `/#/library`           | Authenticated    | Personal books with quote counts                       |
| `/#/books/:userBookId` | Authenticated    | Book metadata and quotes                               |
| `/#/words/new`         | Authenticated    | Choose a book/collection; create a quote or definition |
| `/#/quotes/new`        | Authenticated    | Compatible alias for Add words                         |
| `/#/settings`          | Authenticated    | Redirect to library; Settings temporarily hidden       |
| `*`                    | Public           | Not-found page                                         |

Implement a shared `AppShell` with header, logo, navigation, main landmark, and responsive mobile layout. Signed-in navigation offers Library, Add words, and a direct Sign out button with pending/error feedback. Hide Settings for now and redirect its existing URL to the library. Protected routes must wait for initial auth resolution before redirecting. Preserve intended navigation where reasonable.

## 6. Data model

All IDs use UUIDs unless an external identifier is specified. Use `timestamptz` for timestamps and `created_at`/`updated_at` where appropriate. Create SQL migrations under `supabase/migrations/`.

### `profiles`

- `id uuid primary key references auth.users(id) on delete cascade`
- `display_name text null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

Create a profile on signup using a safe database trigger or explicit idempotent provisioning. Users may read/update only their own profile.

### `books` (shared catalog)

- `id uuid primary key default gen_random_uuid()`
- `source text not null` (`open_library` or `google_books`)
- `source_id text not null` (Open Library work ID, e.g. `OL66554W`, or Google Books volume ID)
- `title text not null`
- `authors text[] not null default '{}'`
- `description text null` (store plain/sanitized text)
- `published_date text null` (Open Library search supplies a first-publication year; do not invent edition precision; preserve legacy dates)
- `cover_url text null`
- `isbn_10 text null`
- `isbn_13 text null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- `unique (source, source_id)`

Catalog books are readable by authenticated users. Do not allow arbitrary client updates/deletes of shared metadata. Implement a **narrowly scoped, security-reviewed** catalog upsert mechanism: either an authenticated SQL RPC that validates/normalizes allowed fields and uses `ON CONFLICT (source, source_id)` or another Supabase-supported trusted pathway. Never expose a service-role key to the browser. New catalogue records accept `open_library` and `google_books`; existing records from both providers remain readable and support additional quotes through the same ownership-checked RPC. Enforce work IDs (`OL` + digits + `W`) for Open Library; enforce size limits and safe URL formats. Catalog upsert must not allow a caller to modify another user's quotes or library.

### `user_books`

- `id uuid primary key default gen_random_uuid()`
- `user_id uuid not null references auth.users(id) on delete cascade`
- `book_id uuid not null references public.books(id)`
- `created_at timestamptz not null default now()`
- `unique (user_id, book_id)`

Only the owner can read or mutate their rows. For the initial product, retain a book in the library when its last saved item is deleted; document and test this behavior. A library entry is not created by merely selecting a search result.

### `quotes`

- `id uuid primary key default gen_random_uuid()`
- `user_id uuid not null references auth.users(id) on delete cascade`
- `user_book_id uuid not null references public.user_books(id) on delete cascade`
- `text text not null` (trimmed, non-empty; e.g. max 10,000 chars)
- `page_number text null` (text supports Roman numerals/locations)
- `note text null` (e.g. max 5,000 chars)
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

Enforce that `quotes.user_id` matches the `user_books.user_id` of its parent via a composite foreign key (`unique (id,user_id)` on `user_books` and `foreign key (user_book_id,user_id) references user_books(id,user_id)`) or an equivalent database constraint. RLS alone is not a substitute for relational integrity. Users can CRUD only their own quotes.

### Atomic write operations

Implement an authenticated `save_quote_with_book` RPC/transaction that: validates input, finds or creates a catalog book safely, finds or creates the caller's `user_books` row, inserts the quote, and returns the quote and user-book IDs. Derive user identity from `auth.uid()` rather than accepting a trusted user ID from the client. Handle concurrent saves with unique constraints and `ON CONFLICT`. Use appropriately restricted `SECURITY DEFINER` only if necessary, fixed `search_path`, explicit grants, and no broad bypass of RLS. Add a transactional delete operation or trigger that retains `user_books` after the last quote is deleted, with concurrency safety.

### Static public homepage quotations

The signed-out homepage immediately displays one of three site-owner-supplied static entries from `src/content/homepageQuotes.ts`. Choose randomly once per component mount, keep the choice stable during the visit, and permit repeats. Store each quotation with its author, book and publication year; retain the owner-supplied wording and credits, including identical text on two entries. Do not request saved user quotes or show a quote-loading state. Show the full quotation without an internal scroll area.

Remove the historical security-definer `get_random_homepage_quote()` RPC with migration `202610250001_retire_public_quote_sampler.sql` and remove its unused frontend service. Anonymous and authenticated callers must no longer obtain a random projection of another user's quotation text or credits. Refresh the REST schema cache after dropping the function, preserve raw-table RLS and ownership constraints, and verify anonymous, owner and other-user calls fail with no data. Do not delete saved data. The signed-in personal library hero continues to sample only the caller's own saved quotes. Apply the migration to hosted Supabase as well as locally; frontend deployment alone cannot revoke database access.

## 7. RLS and security requirements

- Enable RLS on every public table, including `books`.
- Profiles, user_books, and quotes: users may access only their own rows; verify SELECT/INSERT/UPDATE/DELETE cases.
- `books`: authenticated read; write only through the narrow validated catalog/RPC pathway.
- Never place a Supabase service-role/secret key in frontend code, `.env` committed files, or GitHub Pages build artifacts.
- The Supabase publishable key and project URL may be embedded in the static build; security relies on RLS.
- Use parameterized Supabase operations; never interpolate untrusted strings into SQL.
- Treat Open Library HTML descriptions as untrusted; render plain text or sanitize safely, never use raw `dangerouslySetInnerHTML`.
- Validate form data in UI and at the database/RPC boundary; client validation alone is insufficient.
- Avoid exposing user data in logs or analytics. Do not introduce analytics by default.
- Configure auth email confirmation, password reset, allowed redirect URLs, and session handling for localhost and the GitHub Pages deployment URL.
- Ensure any auth redirect query/hash handling is compatible with `HashRouter`; test the actual Supabase callback flow, including password recovery.

## 8. Open Library integration

Implement `src/services/booksApi.ts` and a normalized `BookSearchResult` type. Use `https://openlibrary.org/search.json` with a title/author query, requesting only `key,title,author_name,first_publish_year,cover_i`. Normalize `/works/OL…W` and bare work IDs to `OL…W`. Work IDs identify catalog books; do not infer a particular edition or ISBN from the work. Requirements:

- Search only after 2–3 characters; debounce about 300 ms. Use the API's default relevance order, without `sort=new`, to include relevant works of any publication year. Within the 12 returned matches, rank exact titles first (ignoring case, punctuation, spacing and leading English articles), then favour valid covers within exact/non-exact groups. Preserve API order for ties. Do not exclude books without covers or issue extra ranking requests.
- Request cancellation using AbortController; ignore stale responses.
- Cache with TanStack Query and avoid excessive calls. Space metadata requests at least 1.1 seconds apart per tab, including selected-work lookups and retries; honor Retry-After. This is not a global per-IP rate limiter.
- Retry transient HTTP 408/429/500/502/503/504 and network failures up to three total attempts with exponential equal jitter and Retry-After, within a 20-second overall deadline. Cancellation stops queued requests and backoff; permanent errors fail immediately. Serialize request starts rather than response completion to avoid slow-request head-of-line blocking.
- Fetch `/works/OL…W.json` only after selection for the optional description. Support string and object descriptions; show a recoverable failure and allow saving without a description.
- Use first-publication year as the date at available precision. Use direct Cover ID URLs under `https://covers.openlibrary.org/b/id/` and link back to Open Library.
- Show loading, no-results, error, and retry states.
- Keyboard-accessible combobox/listbox semantics (prefer a tested accessible component).
- Each suggestion displays cover placeholder or thumbnail, title, authors, and publication year if present.
- After selection, show title, authors, publication date (at available precision), description, and cover.
- Map missing or inconsistent API fields safely. Deduplicate identical source IDs.
- Support a manual-entry fallback for books not found **only if** the chosen data model is extended with a separate validated `manual` source and generated stable source IDs; otherwise explicitly defer manual entry and state this in the UI.
- Book metadata and image URLs are third-party content. Use HTTPS URLs when available and handle missing/broken covers.

Configuration: no API key is required. Respect [Open Library usage guidance](https://openlibrary.org/developers/api#usage), register the deployed application, and cache human-driven lookups. A static browser client cannot reliably identify itself using a custom User-Agent and must not claim the higher identified-client rate limit. Before high-volume deployment, arrange a registered/identified pathway with shared caching and rate limiting.

## 9. Frontend architecture

Suggested tree:

```text
.github/workflows/deploy.yml
public/
src/
  app/App.tsx
  app/router.tsx
  app/providers.tsx
  components/layout/AppShell.tsx
  components/books/BookSearch.tsx
  components/books/BookCard.tsx
  components/books/BookDetails.tsx
  components/quotes/QuoteForm.tsx
  components/quotes/QuoteCard.tsx
  components/ui/
  features/auth/
  hooks/
  lib/supabase.ts
  lib/env.ts
  pages/LandingPage.tsx
  pages/LoginPage.tsx
  pages/SignupPage.tsx
  pages/ResetPasswordPage.tsx
  pages/UpdatePasswordPage.tsx
  pages/AuthCallbackPage.tsx
  pages/LibraryPage.tsx
  pages/BookPage.tsx
  pages/AddQuotePage.tsx
  pages/SettingsPage.tsx
  services/booksApi.ts
  services/libraryService.ts
  services/quotesService.ts
  types/
  test/
  index.css
  main.tsx
supabase/migrations/
.env.example
README.md
AGENTS.md
vite.config.ts
```

Use feature-local code where practical. Keep Supabase queries and external API transformations out of presentation components. Use TanStack Query for server state; invalidate library/book/quote queries after mutations. Show user-facing toast or inline error on failures; no optimistic success before server confirmation. Prefer real functionality over extensive placeholder UI.

## 10. UX acceptance requirements

**Authentication:** Include the authentication screens in initial application code so the header Sign in link opens without another page-code download. A new user can sign up, confirm email when required, sign in, refresh without losing their session, sign out, request password reset, and complete password recovery. Unauthenticated access to private routes redirects to login.

**Book discovery:** Entering a title yields autocomplete results. Replace the input search icon with a visible spinner during debounce, queued, and active searches. Keep the search status visible after the field loses focus, identify the input as busy, and stop the indicator on completion or error. With reduced motion enabled, retain static busy feedback and readable status text. Selecting a result displays normalized metadata and a cover if available. Missing data does not crash the page.

**Save quote:** Include the Add words editor in initial application code so navigating to it does not require another page-code download. Share a 30-second, user-scoped library cache between the library page and book picker; update the affected cache from confirmed mutation responses, with targeted background reconciliation. The Add words page offers existing library books with a local title/author filter and external discovery in a single-open accordion. Open library selection by default when saved books are available, otherwise open new-book search. Respect explicit section choices while library data loads. Selecting a saved book reuses stored metadata without Open Library requests, including legacy Google Books entries. Empty/error/loading library states keep external search available. Selecting a book and entering a valid quote creates a catalog record if necessary, creates a single user-library association, and saves the quote in one transaction. Repeated quotes against the same book reuse the same user-library association.

**Library:** Below the library grid, show a full-width hero containing a random quote from the signed-in user’s own library, with author/book attribution and a Refresh button. Refresh must avoid the currently displayed quote when another is available. Disable refresh and explain when the user has only one quote; retain the existing empty-library call to action when none exist. Fetch through an authenticated invoker-rights RPC constrained by `auth.uid()` and RLS; keep query cache keys scoped to the user. The user sees each quoted book once, with cover, title, author, and correct quote count. Selecting a book shows only that user's quotes. Empty libraries show a clear call to action.

**Editing/deleting:** A user can edit their own quote and delete it after confirmation. Removing the last quote retains the corresponding book; explicit confirmed deletion removes the library entry and its saved items. Other users cannot access or mutate these records, including by guessing IDs or direct Supabase requests.

**Navigation performance:** Reset the viewport to the top on route/history-entry and identity changes; disable native history scroll restoration while the app is mounted. Keep explicit editor focus and in-page scrolling. Return compact library summaries without descriptions/ISBNs. Load full metadata when opening/selecting a saved book, including legacy records, without external API calls. Render cached summaries immediately and let full details/quotes load independently; reuse full detail data for 60 seconds and quotes for 30 seconds. Start personal hero and library reads together and retain fresh hero selections across navigation. Preload book code/details/quotes on pointer, keyboard or touch intent with user-scoped keys and deduplication. Lazy-load grid/picker covers with async decoding and explicit dimensions; eagerly load the main detail cover. After a successful server write, update only affected caches from canonical save/edit results and authoritative deletion counts, preserve empty parent entries until explicit deletion, and reconcile incomplete lists in the background. Keep RLS, mutation locks, and account cache isolation intact. After sign-in, preload static library/book/collection modules during idle time without fetching private records; cancel scheduled work on sign-out/unmount and skip it for Save-Data. Reset the route loading/error boundary by destination and user so delayed page code shows a visible accessible spinner immediately while the header stays available. Navigating away must clear the spinner even if the previous module is still downloading. Handle module failures with a refresh option and working navigation. Keep authentication and Add words eager, query activity independent, and existing user-scoped intent prefetching intact. Retain resolved static page components alongside shared import promises so completed preloads render without a first-use code fallback.

**Loading feedback:** Render a branded loading indicator in the initial HTML before JavaScript starts. Keep the application shell visible while lazy pages load. Use shared, labelled spinners for initial reads, Open Library search/debounce/rate-limit waits, selected descriptions, authentication, saving/editing/deleting quotes, and refresh. Show a non-blocking activity indicator for active queries and mutations, including background refetches. Keep existing content visible, disable duplicate submissions, clear indicators on success/error/cancellation, and respect reduced-motion preferences.

**Accessibility:** All forms have labels and errors, search results support keyboard navigation, dialogs manage focus, interactive controls have visible focus, and layouts work at mobile and desktop widths.

**Action consistency:** All quote-adding links/buttons use “Add words” with a leading decorative plus icon, including mobile navigation, empty/populated library states and book/collection details. Keep the icon visible at every breakpoint and preserve existing entry-selection context.

**Browser autofill:** Non-account content forms and free-text fields explicitly opt out with `autocomplete="off"`, including quote text/references/credits/notes, collection names, filters and book discovery. Use descriptive names for unregistered controls and retain React Hook Form registration for quote payloads. Authentication fields retain meaningful `username`, `email`, `current-password` and `new-password` tokens for their respective modes; the retained display-name control uses `nickname`. Do not use hidden credential traps, invalid autocomplete tokens, readonly-on-focus tricks or automatic deletion of user-entered values. Browsers and extensions can override hints, so saved-profile Chrome verification remains separate from clean-browser regression checks.

## 11. Environment configuration

Commit `.env.example`, not `.env.local`:

```dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
VITE_BASE_PATH=/
```

Validate required environment variables and display a clear development-only setup screen when missing. Use Vite's `base` config from `VITE_BASE_PATH`, with `/` for localhost or a custom-domain root and `/<repository-name>/` for a GitHub Pages project site. Avoid hard-coding the repository name.

GitHub Actions should use repository **Variables** for public frontend configuration. Never treat `VITE_*` values as private secrets. Document the Supabase project setup and required allowed redirect URLs.

## 12. CI/CD and GitHub Pages

- Create a GitHub Actions workflow triggered on pushes to `main` and optionally manual dispatch.
- Install dependencies using `npm ci`, run `npm run lint`, `npm run typecheck`, `npm run test -- --run`, and `npm run build`.
- Upload the Vite `dist/` artifact and deploy with official GitHub Pages actions and appropriately scoped permissions.
- Configure Pages to deploy from GitHub Actions, not a branch directory.
- Use `HashRouter` to prevent route refresh 404s on project pages.
- Include README instructions for configuring the GitHub Pages repository settings, deployment URL, Supabase URL allowlist, and custom domains if applicable.
- Add `.gitignore` for local environment files, build output, dependencies, and local tooling artifacts.

## 13. Tests and quality gates

Minimum tests:

1. Open Library response normalization with missing author/cover/date/description.
2. Search debounce/stale request handling.
3. Form validation for blank quotes and length limits.
4. Auth route guard loading, signed-out, and signed-in states.
5. Library query rendering, empty state, and duplicate prevention.
6. Quote create/edit/delete flow with mocked Supabase responses.
7. Database RLS integration tests against a local Supabase instance (document local prerequisites): user A cannot read or mutate user B's profile, library, or quotes; user A cannot attach a quote to user B's user_book; anonymous access is denied; atomic save does not leave orphan library entries.
8. A production build and a GitHub Pages base-path smoke test.

Scripts: `dev`, `build`, `preview`, `lint`, `typecheck`, `test`, `format`, `format:check`. Tests must not require production credentials. Include a small test fixture dataset but do not expose private sample data.

## 14. Execution plan for Codex

Implement in ordered increments and run checks after each:

1. **Scaffold:** Initialize Vite/React/TS, install dependencies, configure ESLint/Prettier/Tailwind, brand tokens, and routing.
2. **Shell:** Build responsive navigation, landing, login, signup, library empty state, book details shell, quote form, and settings page.
3. **Supabase:** Add environment configuration, client, auth provider, auth screens, migrations, RLS, and documented setup.
4. **Book search:** Build normalized Open Library client and accessible autocomplete with tests.
5. **Persistence:** Implement atomic save RPC, quote CRUD, library queries, cache invalidation, and database security tests.
6. **Deployment:** Add CI/CD, README, AGENTS.md, and GitHub Pages smoke test.

Do not mark a feature complete until it is wired to real services and tested. If credentials are missing, complete all locally testable work and report exact setup steps and any blocked end-to-end checks.

## 15. Definition of done

- `npm install` (or `npm ci` with committed lockfile) and `npm run dev` start successfully.
- `npm run lint`, `npm run typecheck`, `npm run test -- --run`, and `npm run build` pass.
- The app builds into static files under `dist/` with no server runtime requirement.
- Authentication and a full search → select book → save quote → library → edit/delete quote flow work against a configured Supabase project.
- RLS is enabled and cross-user access tests pass.
- A GitHub Pages project-path build and refresh on private routes work.
- README documents setup, Supabase migrations, API configuration, local development, test commands, deployment, and limitations.
- No secret credentials are committed or exposed in the build.

## 16. Codex instructions

Create an `AGENTS.md` summarizing architecture, conventions, security requirements, commands, and the definition of done. Implement this specification rather than only restating it. Prefer simple, maintainable patterns and small components. If you must deviate from the spec, document the rationale. At the end, report what is working, commands run and results, setup actions still required, and known limitations.

**Initial Codex prompt:**

> Read `DOGEAR_TECHNICAL_SPEC.md` fully. Build the Dog-eared application foundation and functional vertical slice in this repository following the specification. Start by inspecting the existing repository, then implement in the prescribed order. Use current compatible stable dependencies. Do not introduce a custom backend or expose privileged Supabase keys. Run lint, typecheck, tests, and production build, fixing issues before finishing. If Supabase credentials are not configured, implement migrations and mocked tests, then document exact manual setup and any unverified integration steps. Provide a concise final report of files changed, checks run, remaining configuration, and any deviations.

## 17. Collections extension

Collections are private, user-owned alternatives to books for personal lines, overheard words, lyrics and other quotations. The Add words picker has three mutually exclusive panels: Choose from your library, Find a new book and Create a collection. Existing entries default to the library panel; an empty library defaults to book discovery. On Add words, new collections persist with their first saved item. The independent Add book or collection flow can also explicitly create an empty collection.

Each quote belongs to exactly one owned book association or collection, enforced by a database check and composite ownership foreign keys. Collection names trim whitespace, have 1–120 characters and are unique per owner ignoring case. Collection routes use `/collections/:id`; book routes remain unchanged. Collections support renaming, local library filtering, cached detail navigation and quote CRUD. Empty entries are retained after their final saved item moves or is deleted.

Optional quote-level author/speaker and source credits are independent of the private collection name. Book quotes initially derive attribution from immutable book metadata. Moving snapshots those credits; users can review or clear them. Blank credits remain blank. Moves retain quote IDs, creation dates, content, notes and references, and can create a collection atomically. Source changes clear publication years. All mutations share the per-user library transaction lock before existing book locks.

The public homepage uses three static editorial entries. The historical public sampler is retired; quotation text and credits are owner-only under RLS, along with collection names, notes and other private fields. The separate authenticated hero samples only the caller's books and collections and includes the private destination needed for navigation. RPCs restrict execution and enforce caller ownership; direct collection/quote-parent writes remain denied. Collection tables use RLS. User-scoped caches update from canonical mutation results, with targeted background reconciliation.

Collection appearance: thumbnails display the collection name with a single-line ellipsis for long names. Background, icon, text and border colours are editable at creation (including creation during a move) and from Edit collection alongside the name. Existing collections receive paper/forest/gold defaults. Store colours on the private collection as validated six-digit hex values; reject invalid values atomically and preserve caller ownership checks. Library, picker and detail views reuse saved appearance and existing thumbnail dimensions.

Colour selection uses a fixed, coordinated palette of 12 named swatches for each appearance field, rather than native free-form colour pickers. Swatches provide at least 44 × 44 px tap targets, labelled native radio controls, keyboard focus and a selected checkmark. Previously saved colours outside the palette remain unchanged until a user selects a swatch.

Each appearance field uses a compact dropdown showing its current colour chip and name. Only one palette opens at a time; choosing a swatch closes it and returns focus to the trigger. Escape or clicking outside closes the palette. The panel expands within the form so it remains usable inside scrolling mobile dialogs.

Collection icons use a compact dropdown with labelled icon previews, native radio choices, 44 px tap targets and the same close/focus behaviour as colour dropdowns. Persist one allowlisted icon ID on each private collection: layers (default), music, tv, book, speech, paw-print, user, face-grinning, face-slightly-frowning, star or brush. Creation, edit and move-to-new-collection support the icon choice. Preserve icons on colour-only/name-only edits and preserve the existing icon colour. Existing collections default to layers. The historical public quote projection remains retired.

Temporary UI scope: hide the four colour dropdowns on every collection appearance form while retaining the icon picker, colour UI code, validation, storage and rendering. Preserve saved colours when editing names/icons or adding quotes.

## 18. Optional Google Books provider

Retain Open Library as the default and offer a Book catalogue selector when `VITE_GOOGLE_BOOKS_API_KEY` is configured. Google uses volume IDs and a separate cancellable request path; Open Library keeps its work IDs, request spacing and description-on-selection flow. Debounce, labelled loading/error/retry states and provider-scoped caches apply to both. Switching catalogues must hide stale results and cancel old requests. Do not combine results, silently fall back, or relabel existing books.

Google searches request up to 12 relevant books with compact volume metadata, including descriptions, ISBNs and available dates. Treat all data as untrusted, bound fields, render descriptions as plain text, validate IDs/dates/ISBNs, and upgrade safe cover URLs to HTTPS. Selection must not issue a redundant description request. Include Google attribution and prominent per-result/detail source links. Saved metadata continues to use Supabase independently of the active discovery provider.

The Google browser key is optional and public in the static bundle. Keep real values out of source control and restrict the key to Books API and approved website origins. Pass its repository variable into the production build. Migration 010 enables new Google catalogue records without changing quote ownership, canonical metadata immutability or transaction lock ordering. Preserve all Open Library and existing Google records. Automated tests use fake credentials and fixture network responses; live latency requires verification with the configured key and deployed origin.

Google Books resilience: retry transient connection failures and HTTP 408/500/502/503/504 up to three total attempts, using exponential backoff and jitter, respecting Retry-After and a 20-second overall search budget. Cancellation must stop active requests and delay timers. Do not retry permanent key/permission failures or quota errors embedded in a 503 response. Keep query-library retries disabled to prevent layered retry loops. Retain the loading indicator throughout the attempt sequence and offer an explicit Open Library fallback action that preserves the search term and keeps source identity clear.

Current discovery UI scope: expose only Open Library and suppress the catalogue selector even if a Google Books key is configured. Retain Google integration, retry logic, metadata and database compatibility behind a disabled discovery visibility flag for future trials. Existing Google-sourced library records remain usable.

### Responsive collection UI

Valid 120-character unbroken collection names must fit 320, 390, 768 and 1440 px widths without horizontal page scrolling. Clamp library titles to three lines but wrap full detail titles. Keep mobile primary navigation and quote actions at least 44×44 px, with Delete visually separated. Collapse optional collection appearance under “Customise collection”, use a compact mobile selected summary, and focus/scroll to the quotation field after selection. Edit/move dialog actions stay outside the scrolling form body; use a compact edit preview. Escape closes an open nested appearance chooser before dismissing its enclosing dialog and preserves the draft. Colour controls remain hidden; palette contrast changes are deferred. Validate real mobile keyboards and assistive technologies separately from viewport emulation.

Book description previews when choosing books wrap without an internal scroll area and display at most 320 Unicode characters including `...` when truncated. Preserve the full stored description; only presentation is shortened. Descriptions of 320 characters or fewer remain unchanged.

## Design review implementation — 25 October 2026

- Set the HTML document title to exactly `Dog-eared — Keep the words that stay with you.`. Render the shared `dog-eared.` wordmark with the typographic hyphen entity `&#8208;`, zero letter spacing on the hyphen itself and `0.06em` optical margins. Keep surrounding letters tightly set. Use the same treatment in navigation, footer, setup and pre-JavaScript startup HTML. The application name and user content remain unchanged.
- Saved book/collection names are the primary page heading; “Your words” is a secondary section heading. Use a shared compact cover/name/attribution layout, with Edit collection grouped into the identity area. Selected items in the editor remain secondary headings.
- Saved-book pages omit the “About this book” description disclosure and Open Library link. Selected-book descriptions still span the metadata width, wrap in normal document flow and remain capped at 320 Unicode characters including `...`. Full stored metadata is unchanged.
- New quote forms keep optional attribution, source, reference and notes under “Advanced” (or “Add details” for ordinary book quotes). Existing saved details open automatically when editing. Closing the disclosure preserves registered values; validation reveals and focuses an invalid optional field. Saving only quotation text requires no metadata interaction.
- Hide the redundant preselection editor placeholder on mobile; keep the unbounded saved-library picker list and compact selected-collection summary.
- The private library hero previews at most 160 Unicode characters, retaining at most three source lines. Longer passages offer “Read full quote” and “Show less”, expanding in document flow without nested scrolling. Refresh resets expansion. Do not truncate stored quotes or change the public homepage's complete static quotation.
- Onboarding introduces both books and non-book collections; “library” names the whole space and “collection” names a non-book entry. Preserve the owner's homepage quotations and the explicit homepage eyebrow “A home for words in your life”.
- Shared surface, border, muted-text, spacing, radius and supporting-type tokens reduce drift. Useful supporting metadata uses 13 px, decorative labels use 12 px, form input text stays 16 px, and personalised thumbnail names remain visible/truncated where space allows. Preserve saved colours and hidden colour controls.

## Favicons and application metadata

Provide `favicon.svg`, 16/32/96 px desktop PNG icons, a classic 16/32/48 px bitmap-frame `favicon.ico`, a 180 px Apple touch icon and `site.webmanifest`. Use white (`#FFFFFF`) logo paths. Browser favicons retain circular forest (`#203b35`) backgrounds with transparent corners. The 180 px PNG Apple touch icon and Android manifest icons use fully opaque square forest backgrounds, including a separately padded maskable icon whose artwork remains within the central safe circle. Version the Apple touch link and manifest image URLs when changing artwork to avoid reusing old transparent assets. Declare Apple/mobile app names and touch metadata in the HTML head. Manifest name/short name are Dog-eared, with 192/512 px standard icons and a 512 px maskable variant. Preserve the current document title.

Use `%BASE_URL%` for HTML asset links; manifest identity, launch URL, scope and icons resolve relative to the manifest location for root/project-path deployment. Keep committed assets reproducible via `npm run icons:generate` using the existing SVG source and Playwright Chromium. Browser/OS launchers choose the installed icon silhouette; Android and iOS install assets must remain opaque to every edge. Verify alpha, corner colours and maskable safe-area padding in browser tests, and verify fresh physical Android and iOS installs separately.

## Quotes and definitions — 26 October 2026

This section extends the original quote-only requirements. Every saved item is a quote or definition, attached to exactly one owned book association or collection. Keep existing quotation IDs/content and legacy RPC compatibility. All shared creation actions use **Add words** with a leading plus; the editor stays eager at `/words/new`, with `/quotes/new` retained as an alias.

After parent selection, show Quote / Definition buttons with Quote selected initially. Definitions require a trimmed word/short phrase of 1–120 characters and a nonblank meaning of up to 10,000 characters; optional source, reference and private notes remain available. Maintain independent in-memory drafts for the two modes across parent changes. Clear drafts on exit/account change, never store private content in browser history or persistent storage. Saved item type is immutable; editing changes content, not type.

Provide an optional **Find meaning** English lookup through Free Dictionary API. Send only the normalised term on explicit action, encode it safely, cancel stale work, bound timeout/retries and retain manual entry on all failures. Cache in memory under user-scoped keys. Show meanings grouped with part of speech, five initially with Show more, and explicitly select/replace the meaning. Render untrusted data as plain text; accept only safe HTTPS source/licence links. Persist attribution separately from book/source credits, including after adapting a dictionary meaning. Do not present the book author as author of a definition. No audio, synonyms, automatic lookup or type conversion is required.

Detail pages use a mixed newest-first list with All / Quotes / Definitions and term/meaning/text filters. Definitions display the term as a heading with the meaning below, not as a quotation. Show type-aware library counts and include definitions in the private random hero with their parent link. Lookup attribution remains stored as metadata but is not shown in the editor, cards or hero. Preserve edit/move/delete flows, source metadata and ID on moves, canonical count/cache reconciliation and empty-entry retention across both types. Keep static public homepage content unchanged.

All reads and writes require authentication and ownership. New RPCs use fixed search paths, restricted grants, bounded input and existing lock ordering. Additive migration `202610260001_definitions.sql` introduces the discriminator/term/provenance, canonical mixed counts/detail reads and owner-only mixed hero/delete endpoints; older saves default to quote. Deploy the migration before the frontend. Verify manual/lookup saves, failures/cancellation/drafts, editing, moves, mixed counts, concurrency, anonymous/cross-user denial, and mobile/desktop layouts.

Dictionary suggestions apply conservative whole-word US-to-UK spelling conversion before display/selection. Preserve casing, punctuation, Unicode word boundaries, URLs and attribution. Use explicit known variants, not general suffix rules; omit context-dependent pairs such as practice/practise and program/programme. Never rewrite user input, existing saved definitions or quotations. Keep the API English endpoint and a separate en-GB result cache identity. This is best-effort spelling adaptation, not guaranteed UK-only source data. Recheck meaning length after expansion.

Library page order: the width-constrained “Your library” heading with Quick add and Add words appears first, followed by the width-constrained library grid, then the full-width personal quote/definition hero. Keep the heading visible during loading, errors and empty states; empty libraries omit the hero. Preserve shared responsive gutters and normal document reading order.

## Browser-only photo text extraction

New and existing quotes and definitions share an optional English photo extraction action: a 44 px camera icon button overlaid inside the bottom-right corner of the quotation/Meaning field, with 68 px bottom padding reserving space for the control. Label it Extract text from image for assistive technology. Use native album/file and rear-camera capture inputs, retaining browser fallback. On mobile, present these as two full-width tiles stacked in one column filling the available dialog body. Hide both after selection; a Clear text button in the dialog footer clears the image, cancels stale work, releases image resources and restores the tiles/focus. Let the selected preview use the reclaimed space. Present a full-screen crop dialog on narrow screens with touch and keyboard freeform cropping, 44 px handle targets, percentage-based selection preserved on viewport rotation, and the whole image selected initially. Centre desktop dialogs horizontally and vertically; keep narrow-screen dialogs full-screen. Keep Cancel and Extract actions in a full-width footer outside the scrolling body, respecting device safe areas. Restore focus after dismissal/insertion and announce progress/errors. Real iOS Safari and Android Chrome validation is required for mobile acceptance; emulation alone is insufficient.

Use lazy-loaded Tesseract.js in an owned worker tree. The photo dialog and crop-control code preload while the editor is idle (except when Save-Data is enabled), or on camera-button hover, focus or touch. This does not start OCR or fetch its model. If the dialog code is still loading when opened, “Loading photo tools…” shows a reduced-motion-aware spinner and a Cancel action. Prepare the engine when the OCR dialog opens, before any image is sent, so setup overlaps selection/cropping. Cache only public English model data in version-keyed IndexedDB entries; never persist photos or extracted text. Dispose of prepared workers on dialog exit, clear-image, account/mode changes and timeout; recognition completion disposes its worker to release private image memory. Serve lockfile-pinned worker/core/English integer-model assets from the static app through Vite's base path; no runtime CDN. Accept one JPEG/PNG/WebP up to 20 MiB/32 megapixels, decode its orientation and downscale only the selected region to a maximum 3,000-pixel longest edge. Explain unsupported formats and permit manual typing throughout. Provide cancellation and a two-minute recognition deadline.

Fill an empty text field directly; otherwise preview the result and explicitly choose Replace, Append (separated by a blank line), or Discard. Read the current field value at insertion time. Update form validation/dirty state and independent in-memory editor drafts; retain the 10,000-character validation without silent truncation. Clear dictionary attribution when OCR changes a definition's Meaning. Never autosave.

Keep images, cropped canvases and OCR results in memory only, outside private query caches, browser history, logs and persistent storage. Upload no image bytes. Dispose of workers, object URLs and canvases on cancellation, image replacement, route/editor exit, mode switch and account change; ignore stale results. Preserve existing text on failure or empty results. Only the normal owned save operation persists the final text; schemas, RPCs and database types remain unchanged.

## Quick add and library entry creation — 22 December 2026

This extension supersedes historical last-item cleanup requirements. All existing and newly created books/collections remain when emptied. Keep legacy mutation signatures while removing automatic parent deletion from quote deletion and move paths. Additive migration `202612220001_quick_add_library_entries.sql` adds an owner-only `is_quick_add` marker with at most one marked collection per user; no eager collection provisioning or destructive backfill.

Expose a separate eager Quick add editor at `/words/quick` in navigation and the library heading, retaining Add words and its canonical/alias routes. Render it without parent reads; share quote/definition modes, validation, dictionary lookup, draft isolation and camera/OCR. Save through authenticated `save_quick_item`, atomically finding or creating the owned default Unsorted collection and returning canonical saved-item and entry data. Existing owned Unsorted names may be adopted without overwriting content/appearance. Rename keeps the destination identity; deletion allows recreation on the next quick save. Successful saves open the returned collection; failures preserve input.

Show an Add book or collection card first in the signed-in library grid, including empty/loading/error states. `/library/new` uses discovery and collection appearance controls without a quotation editor. Explicit Add book/Add collection RPCs create zero-item entries or reuse an existing owned entry, preserving immutable catalogue metadata and existing appearance. Search selection alone writes nothing. Render zero counts and appropriate detail empty states, include empty entries in destination pickers, and hide the hero when total saved words is zero. Keep the public homepage unchanged.

Add an explicit Delete book/Delete collection action to detail pages. Confirm the entry name and permanent deletion of all contained quotes/definitions; cancellation changes nothing. Delete through `delete_library_entry`, leaving shared catalogue records and other owners untouched. All creation, saving, movement and deletion functions keep fixed search paths, restricted grants, caller ownership, bounded validation and the per-user library lock before book locks. Only canonical mutation results update user-scoped caches; zero remaining words no longer removes a parent or forces navigation. Explicit entry deletion clears its cached items/detail, reconciles the hero and returns to the library.

Regenerate database types and update prior cleanup tests. Verify typed quick saves/OCR, failures, renaming/recreation, concurrent first saves, explicit empty creation, duplicate reuse, retention through legacy/current mutation paths, cross-user denial, cascading deletion and root/project browser flows. Verify development Strict Mode and mobile layouts at 320/390/768/1440 px; real-device checks remain separate. Apply the migration before deploying the matching frontend; never reset hosted data.

## Compact inner-page headings

Keep the signed-in library heading unchanged. Add words, Quick add and Add book or collection use a smaller title beside a labelled 44 px back-arrow link to the library. Omit decorative eyebrow copy and use brief supporting text. Reduce top/section spacing on creation and book/collection detail pages, especially on mobile, so primary controls appear earlier. Retain full wrapping titles, semantic headings, visible keyboard focus and accessible touch targets.

## Dedicated Move page — 22 December 2026

Replace Move dialogs with the protected ID-only route `/words/:itemId/move`. Fetch the owned item and its parent under user-scoped query keys; direct links and refresh work without private history state. Load fresh item data before initialising its in-memory draft, including after separate Edit operations. Missing/inaccessible records reveal no other user's data.

Use the compact page heading with a labelled back arrow to the source. Show a 160-character quote/meaning preview and definition term, current parent and preserved credits. Edit expands the shared editor with OCR, dictionary lookup and Advanced fields (initially collapsed, including for existing details; validation reveals invalid hidden fields); Done editing collapses without persisting. Keep item type immutable and retain the separate Edit action. Place source/editor and destination choices in two desktop columns and stack them on mobile. Use covers/icons, a selected destination summary and a sticky Cancel / Save and move action bar with 44 px controls, safe-area spacing, bounded long titles and accessible errors/focus.

Reuse library filtering, Open Library discovery and collection appearance. Exclude the current parent; if no other entries exist, open book discovery. New book descriptions load only after selection. Changing destinations retains edits. Selection creates nothing. Save and move requires a different destination and validates all fields; success opens the canonical destination. Preserve original attribution by default; never replace it with destination metadata or attribute definitions to book authors. Cancel/back returns to the source. Leaving discards drafts immediately without a prompt.

Additive migration `202612220002_move_library_item.sql` introduces owner-only `move_library_item(item_id, target, item)` with existing destination IDs, new book metadata or a new collection name/appearance. Reuse validated add/move/edit helpers under the per-user library lock, before book locks. Moving snapshots original credits before editing; any failure rolls back new destinations, edits and movement together. Keep item IDs, creation dates, immutable catalogue metadata, parent ownership, empty entries and legacy RPC compatibility. Return the canonical move-result shape; update both item lists, source/destination counts and hero text/credits. Guard late callbacks after route/account changes and clear drafts with protected state. Regenerate database types and apply the migration before deploying the frontend. Verify real local auth, cross-user denial, rollback after creation, concurrency, retry/draft retention, source exclusion, edits/OCR, direct links, account changes and root/project mobile/desktop navigation. Physical device validation remains separate.

Saved book and collection headers share one component for their cover, type label, semantic title, supporting details and optional actions. Preserve book authors/publication dates and collection supporting text, while using the same muted detail styling and spacing. Place Delete book inside the identity action row; Edit collection and both deletion actions share underlined text-button styling, 44 px targets and wrapping mobile layout. Keep catalogue editing unavailable, selection previews secondary headings, and provider metadata/attribution unchanged.
