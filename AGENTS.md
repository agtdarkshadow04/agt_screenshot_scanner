# Agent guide — AGT Screenshot Scanner

AGT Screenshot Scanner reads No Man's Sky discovery data (systems and planets first, later creatures and flora) from
screenshots, for the Alliance of Galactic Travellers. **All scanning runs in the player's browser**, in plain
TypeScript (no WebAssembly): screenshots are never uploaded or stored, players have no accounts, and their
discoveries stay in their own browser, exportable in portable formats. The plan, with every decision taken with the
maintainer, is [`docs/PLAN.md`](docs/PLAN.md).

The app is **AGPL-3.0-or-later** free software. A React 19 + Vite public UI (`index.html` → `src/`) and an admin
dashboard (`admin.html` → `src/admin/`) are served, with the REST API under `/api/`, by a **Fastify 5** server
(`server/`, Node.js 26, TypeScript). The server holds only the single Admin, its sessions, the dashboard settings and
the log store; it has no members, no AGT sign-in, no uploads, no anonymous writes (so no ALTCHA, §11), no Discord and
no outbound requests. This version is the **skeleton**: the page says the scanner is coming soon.

**Database: SQLite** (`better-sqlite3`, DATA-2): one Admin writes settings rarely, one process, tiny data. The server
opens `storage.dataDir/storage.databaseFile` (default `data/agt-screenshot-scanner.sqlite`) and applies the
migrations at startup. Deployment: Docker Compose (service `screenshot-scanner`, port 8085 on loopback, volume
`screenshot-scanner-data`) or a systemd service on Ubuntu/Debian (`deploy/agt-screenshot-scanner.service`), with
`deploy/Caddyfile.example` for TLS (README, Installation).

This app follows the **[AGT Web Application Specification](docs/agt-webapp-spec.md) v8.1.0**
(`agtdarkshadow04/agt_webapp_specification@v8.1.0`; the app registry row, §2.1, is in 8.1.1). Read it before
changing architecture, API, security, UI or deployment. `docs/agt-webapp-spec.md` is a pinned copy of that tag: never
edit it (SPEC-2; `server/test/spec.test.ts` checks its SHA-256). Propose rule changes as a PR to the spec repository
(SPEC-4); move to a newer spec version in a PR of its own (SPEC-3). When the spec is silent, follow its reference
implementation `agtdarkshadow04/agt_event_calendar` at the spec's Reference version (3.1.0, also SQLite), which
this app was built from.

## Branches

- `main` is the default branch. Work on a feature branch and open a PR into `main`.

## Commands

Requires Node.js 26 and npm 11.20 or newer within npm 11 (`engines`, `engine-strict=true` in `.npmrc`). Install with
`npm ci`.

```bash
npm run check           # lint + test + build — run this before every commit
npm run lint            # tsc -b over the app, node and server projects (strict, no unused symbols; no ESLint)
npm test                # test:client (src/lib/**/*.test.ts, tests/corpus/*.test.ts) + test:server (server/test/*.test.ts)
npm run test:e2e        # build, then the Playwright browser tests in tests/e2e/ against the real server (needs Chromium)
npm run build           # Vite build → dist/, server bundle → dist-server/index.mjs
npm run test:corpus     # the reading pipeline over the corpus checkout in corpus/ (README, Test corpus); not part of check
npm run train:classifier  # retrain src/lib/detect/classifierModel.json on the corpus checkout (when the lock moves)
npm run cut:templates   # cut public/glyphs/templates.json from the corpus checkout, after a held-out report (when the lock moves)
npm run train:recognizer  # train public/recognizer/model.json and model.bin on the corpus checkout, after a held-out report (when the lock moves or a reader changes)
npm run check:licenses  # every package in package-lock.json has an AGPL-compatible licence (CI runs it)
npm run dev:server      # build and run the server on 127.0.0.1:8085 (reads ./config.yaml if present; data in ./data/)
npm run dev             # Vite dev server on :5173, proxies /api/ to :8085
```

Run a single test file:

```bash
npx esbuild server/test/backup.test.ts --bundle --platform=node --target=node26 --format=esm --packages=external --loader:.sql=text --outdir=.test-build/server --out-extension:.js=.mjs && node --test .test-build/server/backup.test.mjs
npx playwright test tests/e2e/pages.spec.ts -g "name"   # one browser test file, or one test (after npm run build)
```

`npm run test:e2e` starts `node dist-server/index.mjs` itself on a fresh data directory with a test `config.yaml`
(`playwright.config.ts`, port 18085); it needs Chromium (`npx playwright install --with-deps chromium`, or
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` pointing at an installed one). CI (`.github/workflows/ci.yml`) runs `npm ci`, the
install-script check (STACK-7), the licence check and `npm run check`, then `npm run test:e2e`, and builds the image
with `SOURCE_COMMIT` and starts the Compose stack until it is healthy, checking that the bundle's Source code link
names the commit (TEST-8), and `npm run test:corpus` on the corpus checked out at `tests/corpus/corpus.lock` (cached
per commit, no credentials), on pull requests and pushes to `main`.

## Where things live

| Path | Purpose |
| --- | --- |
| `docs/agt-webapp-spec.md` | Pinned copy of the AGT Web Application Specification v8.1.0. Never edit; `.gitattributes` keeps it byte-identical |
| `docs/PLAN.md` | The development plan: decisions, screens and fields, the scanner's design, licensing, the test corpus, the steps |
| `CHANGELOG.md` | Release notes (Keep a Changelog 1.1.0), newest first; `server/test/version.test.ts` checks it against `package.json` |
| `CONTRIBUTING.md` | How members send screenshots for the public CC0 test corpus (directly to the maintainer, who strips their metadata) |
| `LICENSE` | The AGPL-3.0 text |
| `config.example.yaml` | Every `config.yaml` key, commented out, with its default (CFG-4; `server/test/config.test.ts` checks it) |
| `server/index.ts` | Entry point and the only file that reads `process.env`: `AGT_SCREENSHOT_SCANNER_CONFIG_FILE`, `_SETUP_PASSWORD`, `_SERVER_HOST` (passed to `loadConfig()`), `_STATIC_DIR`; opens the log store and the database, refuses to start with one line and exit 1 on a bad config, a failed restore, a database or log store it cannot open, or a failed `listen()` (SRV-8), listens, shuts down on SIGTERM/SIGINT |
| `server/startup.ts` | Server log entries written at startup (version, migrations, config and setup-password warnings), the `restore-failed.json` check |
| `server/config.ts` | `config.yaml`: its TypeBox schema (unknown keys are errors), defaults (port 8085), and `EDITABLE_SETTINGS` (CFG-6): `site.*`, `backup.*`, `logs.*` |
| `server/context.ts` | `AppContext` and the settings precedence: **config file > dashboard > default** (`settingStates()`, `setting()`, CFG-7) |
| `server/app.ts` | `buildApp()`: security headers and CSP (SEC-1..SEC-3; `img-src 'self' blob:` for screenshots shown from memory), rate limits, the error handler, the public routes (`/api/health`, `/api/settings/public`), setup and admin sign-in, the static UI |
| `server/authentication.ts` | The one `onRequest` hook (AUTH-9): the Admin cookie `agt_screenshot_scanner_session` on `/api/admin/*` (except the sign-in) and the CSRF header on every admin write |
| `server/adminRoutes.ts`, `server/logRoutes.ts` | Admin API: session, logout, password, settings, backup and restore; the log routes (`/api/admin/logs/*`), which never edit or delete audit entries |
| `server/session.ts`, `server/passwords.ts` | Admin cookie sessions and the recovery session (BAK-11); scrypt hashes and the stored-hash check (AUTH-2) |
| `server/schemas.ts`, `server/openapi.ts` | TypeBox schemas of every route and `@fastify/swagger` (`/api/openapi.json`, API-10..API-13) |
| `server/db.ts`, `server/migrations/*.sql` | Numbered plain-SQL migrations (`MIGRATIONS`, `EXPECTED_TABLES`: `settings`, `admin`, `sessions`), version in `PRAGMA user_version` |
| `server/repository.ts` | All SQL of the main database (SRV-4): settings, the Admin and its sessions |
| `server/dataWrite.ts` | The operation lock (`idle`/`backup`/`restore`/`restore_failed`), `withDataWrite()`, `assertDataWrite()`, `503 maintenance`, the job runner (BAK-8) |
| `server/backup.ts`, `server/zip.ts` | Backup and restore (§12): the archive (`manifest.json`, `database.sqlite`, `config.yaml`), its checks, the pre-restore backup, swap, rollback and `restore-failed.json`; the only ZIP reader and writer (SEC-10) |
| `server/logs.ts`, `server/audit.ts`, `server/migrations/logs/*.sql` | The log store (§13): server log and audit log, pino logger, retention, exports, the IP hash; the one `onResponse` audit hook |
| `server/http.ts` | `HttpError` and `formatMegabytes()` |
| `server/test/` | `node:test` + Fastify `inject()`; `helpers.ts` has `createTestServer()`, `setupAdmin()`, `changeSetting()`, `multipart()`, `makeZip()`; `spec.test.ts` (SPEC-2), `assets.test.ts` (UI-15, UI-16), `backup.test.ts`, `restore.test.ts` and `operations.test.ts` (TEST-4) |
| `src/App.tsx` | The public page: UI-7 chrome (brand lockup, support link, settings button), the maintenance notice, the intro and the scanner panel, and the footer with the AGT links, the licence notice and the **Source code** link (`__SOURCE_URL__`) |
| `src/lib/sourceUrl.ts`, `vite.config.ts` | The Source code link (AGPL-3.0 §13): `vite.config.ts` defines `__SOURCE_URL__` at build time from `repository.url`, the commit (`SOURCE_COMMIT` when set and not empty, else `git rev-parse HEAD` when the app's directory is the top of a clean checkout) or, without one, the release tag of a released version, else the repository |
| `src/translations.ts`, `src/admin/i18n.ts` | Public and admin strings for all 10 locales (I18N-1..I18N-3); brand names in `COMMON_TRANSLATIONS` |
| `src/lib/` | Code shared with the server where it needs it: `api.ts` (API types), `client.ts` (`apiRequest()`, FE-2), `errors.ts` (error and field codes, `errorText()`), `validation.ts` (`isUuidV4()`, `safeHttpUrl()`), `settings.ts` (the `agt_screenshot_scanner_settings` `localStorage` object: font scale and locale), `maintenance.ts` (FE-5), `logs.ts` and `datetime.ts` (the admin log views) |
| `src/components/` | `SettingsModal.tsx`, `MaintenanceNotice.tsx`, `Icons.tsx` (FE-7), `useDialog.ts` (A11Y-2) |
| `src/admin/` | Admin dashboard: `AdminApp.tsx` (setup, sign-in, tabs: Settings, Server log, Audit log, Backup & restore, Account), the panels, `admin.css` |
| `src/agt-base.css`, `src/styles.css` | The AGT base stylesheet, copied unmodified (UI-16); the app's own rules |
| `public/` | The AGT logo, the fonts and their licence files, copied unmodified from the spec's `assets/` (UI-15); `server/test/assets.test.ts` checks them by SHA-256 |
| `scripts/check-licenses.mjs` | The licence check: every package's SPDX expression must be satisfiable from the allowlist (`CC-BY-4.0` only for dev packages) |
| `src/lib/scanner.ts`, `src/lib/screenTypes.ts` | The reading pipeline's entry point (`docs/PLAN.md` §5): `scanScreenshot()` on an RGBA image returns the screen type (or null to ask the player; a chosen type is kept, with `confirmed` false when its landmarks are missing), its landmarks, and the fields read with their status (`portalAddress` in photo mode and `coordinates` on a signal booster, given `templates`; `galaxy` in photo mode and on the galaxy map, `coreDistanceLy`, the galaxy map panel's `selected`, `stellarClass`, `water`, `dissonant`, `dominantLifeform`, `economy`, `wealth`, `sellPercent`, `buyPercent` and `conflict`, and the discoveries page's `name`, `planets`, `moons`, `planetNames` and `moonNames`, given `recognizer`); `SCREEN_TYPES` |
| `src/lib/location/` | Location (§5 step 6): `address.ts` (portal address ⇄ coordinates, the format and region checks of §6), `templates.ts` (`parseTemplates()` for templates.json, `sampleWindow()` at one pixel per HUD unit, `matchWindow()`: normalized cross-correlation at the best offset, with score and margin; `fieldStatus()`: every character above the thresholds or the field is missing), `glyphs.ts` (the 12 glyph cells fitted to the strip's ink, `readPortalAddress()`, `PORTAL_THRESHOLDS`), `coordinates.ts` (the booster line split at its empty columns and colons, `readCoordinates()`, `HEX_THRESHOLDS`) |
| `public/glyphs/` | `templates.json` (the portal glyph and coordinate character templates; never edit or bundle it) and its `LICENSE` |
| `src/lib/recognizer/` | The text recognizer (§5 steps 4–5, §6): `segment.ts` (a line of light text thresholded on its brightest channel, split into characters by connected components, marks sharing columns joined, marks off the line (past a gap of `runGap` cap heights) and specks dropped; each character's 16 × 16 picture, its size and place against the cap height, whether it may be a stem with its dot (`dotted`: two marks, the upper one small and wholly above a stem no taller than an i's), and its two halves when it is wide enough to be two touching characters), `model.ts` (`parseRecognizer()`, the network's inference on `Float32Array`), `decode.ts` (`matchText()` and `chooseText()`, the constrained decode of a closed list: every allowed text scored against the line, split characters and set-apart end marks allowed, the best value with its margin; `matchPattern()`, the same decode over literal words and character slots such as a number between words, with the characters each part was read from; `readFormat()` for formats), `names.ts` (free text: `readName()`, each character as its likeliest name character, spaces from the gaps less each letter's sides (`SIDES`; never between digits or beside a slash, and a gap in `UNSURE_GAP` leaves the name unread), C, O, S, V, W, X and Z as one shape each with the case picked by their height against the line's x-height (`xHeight()`, `CASE_RISE`), the stroke (I or l) and i as one group by height too, a stem with its dot an i when the network reads an i too, a mark wider than its narrow character (`WIDEST`) read as its two halves or not at all, and never a half too wide for its own, and `nameRule()` to pick I or l; `NAME_THRESHOLDS`), `galaxy.ts` (the galaxy under the photo mode strip and on the galaxy map, the core distance, their thresholds), `panel.ts` (the galaxy map's system panel: `findPanelRule()`, the rule under its region line, and `PANEL_LINES`, each row's place below it in HUD units; `choosePattern()`, a closed list of patterns with a margin per field; the readers of the title's "(Current Location)" or "(Visited)", the class line, the Race, Economy and Conflict rows and the trade line, and `readPanel()`, which the scanner and the training tool share), `discoveries.ts` (the discoveries page: `findHeaderBar()`, the header's white bar, and `discoveriesLayout()`, the counts line, the highlighted system's row and the planet and moon rows under it at fixed places from the bar, each row's icon telling a planet from a moon and each row's text checked for a scrolling name, in the row and in the header's title; `readCounts()`, which reads the counts line from past the frame line some pages show and takes a singular word ("1 MOON") as the number 1 when its digit is a stem: narrow and read as 1, I, l or i, and `readDiscoveries()`) |
| `src/lib/vocabulary.ts` | The closed lists (§6), compiled from the corpus's expected values: `GALAXIES`, `LIFEFORMS`, `ECONOMIES`, `WEALTH_LEVELS`, `CONFLICT_LEVELS`, and the stellar classes' `SPECTRAL_CLASSES` and `PECULIARITIES`. The training tool refuses a corpus value missing from its list |
| `public/recognizer/` | `model.json` (the manifest: features, layers, character set, SHA-256) and `model.bin` (the weights; never edit or bundle them) and their `LICENSE` |
| `src/lib/image/` | The image core: `rgba.ts` (`RgbaImage`, boxes, `uiScale()`: one HUD unit in pixels, `toGray()`, `resizeArea()`), `mask.ts` (Otsu, plain and adaptive thresholds, colour masks, row and column counts, `runs()`), `components.ts` (connected components) |
| `src/lib/detect/` | Screen type detection (§5 step 2): `detect.ts` (`detectScreen()`: every type with a verifier in classifier order, the first confirmed wins; a type the player chose is kept, with `confirmed` saying whether its landmarks were found), `landmarks.ts` (one verifier per type in `VERIFIERS`, every size in HUD units; a type without one is never confirmed), `classifier.ts` and `thumbnail.ts` (the softmax model over 32×18 RGB features), `classifierModel.json` (generated by `npm run train:classifier`; never edit by hand) |
| `tools/templates/` | `cut.ts` (`npm run cut:templates`): cuts the glyph and character windows out of the corpus with the readers' own code, reports their accuracy with each system held out (5 folds), and writes `public/glyphs/templates.json` |
| `tools/train/` | `train.ts` (`npm run train:recognizer`): cuts the text lines (`LINES`) with the readers' own code, labels their characters from `expected.json` (the widest characters split when the text is longer, set-apart end marks left out, and a line's `leaveOut` characters not trained on: the counts line's 1, a bare stem), adds copies shrunk to 0.8 and 0.62, trains the network (Adam, jittered pictures, one in ten with a star on it, seeded) in worker threads, reports the text fields (`FIELDS`, read as the scanner reads them) with each system held out (5 folds), and writes `public/recognizer/` only when none reads a wrong value, none reads a field the screenshot marks unreadable, and no closed list reads a value without its expected one |
| `tools/detect/` | Dev tools on the corpus checkout: `train.ts` (`npm run train:classifier`) and `measure.ts`, which runs every verifier on every uncropped screenshot and lists misses, false accepts and each verifier's slowest screenshot (build with esbuild as in `train:classifier`, run with the corpus directory and optionally one type) |
| `tests/corpus/` | The corpus harness (`docs/PLAN.md` §10): `corpus.lock` (the corpus commit), `corpus.ts` (reads `corpus.json` and the `expected.json` files), `decode.ts` (`jpeg-js`, `pngjs`), `harness.ts` (`runCase()`, the summary, `TARGETS`, `checkResults()` against `baseline.json`), `run.ts` (`npm run test:corpus`), `fixtures.test.ts` and `harness.test.ts` (run by `npm test`) |
| `tests/fixtures/screens/` | Screenshot fixtures copied unchanged from the corpus at the locked commit, with `fixtures.json` (setup, screen type, SHA-256, expected values) |
| `tests/e2e/`, `playwright.config.ts` | Browser tests (TEST-6): `setup.e2e.ts` runs first-run setup; `fixtures.ts` fails a test on any console error or CSP violation; `pages.spec.ts` (axe WCAG 2.2 AA, the Source code link), `dialogs.spec.ts` (A11Y-2), `layout.spec.ts` (UI-12 widths, 2× text) |
| `Dockerfile`, `docker-compose.yml`, `.env.example`, `deploy/` | DEP-1 image (`ARG SOURCE_COMMIT`), DEP-2 Compose stack (passes `SOURCE_COMMIT`), the secrets template (DEP-4), the systemd unit (DEP-7) and the Caddy example (DEP-10) |

## Conventions and gotchas

- **Privacy is the design:** screenshots and discoveries never reach the server. Never add a route that receives a
  screenshot, a scan result or a player's discoveries, never log them, and never add analytics. Scanning code goes in
  `src/lib/` (framework-free, with `node:test` tests) and runs in the browser; heavy work runs in a Web Worker
  (`worker-src 'self'`).
- **Licensing:** the app is AGPL-3.0-or-later. A new dependency must pass `npm run check:licenses`; a licence joins its
  allowlist only with a reason in the PR. Never remove or hide the footer's **Source code** link, and keep it built
  from `repository.url` and the commit. Bundled fonts stay unmodified under their own licences (UI-15). The glyph templates
  (`public/glyphs/templates.json`: cut from the corpus, CC0 1.0 for the contributors' rights, the glyph designs and
  the game's typeface Hello Games') are served as their own file and fetched at run time: never import them or
  anything derived from them into `src/`, so no bundle mixes the game's designs with AGPL code
  (`src/lib/location/location.test.ts` checks it). Never edit the file by hand: `npm run cut:templates` writes it.
  The text recognizer's model (`public/recognizer/`, trained on the game's typeface) is kept the same way:
  `npm run train:recognizer` writes it, nothing under `src/` imports it (`src/lib/recognizer/recognizer.test.ts`).
- **Test corpus:** the corpus is its own public repository under CC0 1.0 (`docs/PLAN.md` §10), read by CI with no
  credentials. Fixtures in this repository come from it, metadata stripped; never commit a screenshot that is not
  in the corpus. A change that reads more correctly records `tests/corpus/baseline.json` with
  `npm run test:corpus -- --update` in the same PR (it refuses a missed target or a regression); never edit the
  baseline by hand to make a run pass (TEST-5). A lock move is a PR of its own that updates `corpus.lock`, the fixtures
  (`fixtures.json`), the classifier (`npm run train:classifier`), the templates (`npm run cut:templates`) and the
  recognizer (`npm run train:recognizer`), whose held-out reports go in the PR, and the baseline; `--accept-regressions` is only for
  its changed expected values. A landmark change runs `tools/detect/measure.ts` over the corpus: a verifier must accept
  no screenshot of another type (the scanner must never name a wrong type).
- **Versioning (§21):** the app is pre-1.0 (VER-7): a change that VER-3 calls major bumps the minor version, everything
  else the patch version. Each PR sets `package.json` with `npm version X.Y.Z --no-git-tag-version` relative to the
  last released tag and adds its entries under `## [X.Y.Z] - Unreleased` in `CHANGELOG.md`; if `main` already
  carries an unreleased version at that level or higher, keep it (VER-8). Docs-only, test-only, CI and `AGENTS.md`
  changes need no bump (VER-6). Create tags and GitHub Releases only when the maintainer asks (VER-12).
- **Spec work:** cite rule IDs in commits and PRs (WF-2). One concern per PR (WF-3). When a PR adds a deviation, add a
  row to the table below in the same PR.
- TypeScript `strict` with `noUnusedLocals` and `noUnusedParameters`; lint fails on unused symbols. ES modules. No
  Prettier: match the surrounding style (2-space indent, single quotes, semicolons, trailing commas).
- **Server structure (SRV-1..SRV-3):** only `server/index.ts` reads `process.env`; a new variable must be in the CFG-2
  set (`AGT_SCREENSHOT_SCANNER_*`). Everything else gets what it needs from the `AppContext` passed to `buildApp()`.
  `SOURCE_COMMIT` is read by the build (`vite.config.ts`) only.
- **API routes:** every `/api/` route declares `config: { writesData }` (registration throws otherwise), TypeBox
  schemas (`params`, `querystring`, `body`, every success response and `default` via `errorResponses`), an
  `operationId`, `tags`, a `summary` and `security` (`SECURITY.*`). Response schemas list every field: the serializer
  drops undeclared ones, which also keeps public responses public (API-3). `server/test/openapi.test.ts` fails if a
  route is incomplete or its security is wrong. Multipart bodies are documented with `config.multipartBody`.
- **Errors (API-6, I18N-6):** throw `HttpError` with a snake_case code listed in `ERROR_CODES` / `ADMIN_ERROR_CODES`
  (`src/lib/errors.ts`) and field errors built with `fieldError()`. Every code needs an `error.<code>` / `field.<code>`
  string in all 10 locales. The UI shows errors only through `errorText()` / `fieldErrorText()` (admin:
  `errorMessage()` / `fieldMessage()`), never the English `message`.
- **Data writes (BAK-8):** `writesData: true` means the route changes the main database; session rows and the log
  store are not data. Every writing function in `server/repository.ts` calls `assertDataWrite()` and throws outside
  `withDataWrite()`. Startup and restore write as the operation owner (`asOperationOwner()`).
- **Schema changes:** add `server/migrations/NNNN_<snake_case>.sql` (STRICT tables, `TEXT` UUIDv4 IDs from
  `crypto.randomUUID()`, ISO 8601 UTC times, `created_at`/`updated_at`; DATA-6..DATA-8), append it to `MIGRATIONS` and
  new tables to `EXPECTED_TABLES` in `server/db.ts`. Never edit a migration once it is on `main` in a release.
- **Configuration:** non-secret settings live in `config.yaml` (documented, commented out, in `config.example.yaml`);
  a dashboard-editable setting is an `EDITABLE_SETTINGS` entry plus its `config.yaml` key. Anything that writes the
  `settings` table must refuse or skip keys `config.yaml` defines (CFG-8).
- **Logging (§13):** admin actions go to the audit log only, through `setAudit(request, { targetType, targetId,
  details })`; `details` hold names, changed field names and counts, never passwords, bodies or failed values.
  Server-caused entries use `app.log` with a `source`. Never `console.*` in the server.
- **Security:** never widen the CSP, never add CORS (SEC-6), never use `dangerouslySetInnerHTML` (SEC-11), no
  outbound requests from the server and no CDN assets (SEC-14). Links from settings are shown only as absolute
  `http:`/`https:` URLs with `rel="noopener noreferrer"` (SEC-13, `safeHttpUrl()`).
- **Frontend (§14–§16):** no router, no state library (STACK-2), no CSS framework (STACK-3). Call the API only through
  `apiRequest()`; every dialog uses `useDialog()` (A11Y-2); `localStorage` only through `src/lib/settings.ts`. Never
  edit `src/agt-base.css` or redefine its tokens; size text in `rem`; long headings must wrap at 300 px with 2× text.
- **Translations (§17):** every string the UI shows comes from `src/translations.ts` or `src/admin/i18n.ts`, in all 10
  locales, with the same `{{placeholders}}`; `src/lib/translations.test.ts` and `adminTranslations.test.ts` fail on a
  missing key. Game text is read in English only for now.
- **Tests:** server tests in `server/test/*.test.ts`, client tests next to their file in `src/lib/`, both `node:test`
  with `node:assert/strict`, reading repository files by paths relative to the repository root. UI behaviour is tested
  in the browser (`tests/e2e/`, one worker, axe WCAG 2.2 AA, every UI-12 width). A UI change runs `npm run test:e2e`.
  Never skip or weaken a test to make a change pass (TEST-5).
- **Dependencies:** a new runtime dependency needs a reason in the PR (STACK-1). Every dependency with an install script
  needs an `allowScripts` decision (`npm install-scripts approve|deny <pkg>`, STACK-7); `esbuild` and `better-sqlite3`
  are approved.
- Update `README.md` when a change affects setup, configuration, licensing or user-visible behaviour.
- Commit subjects are short and imperative, with `Refs #<issue>` in the body when working from an issue.

## Deviations from the AGT web app spec

None.
