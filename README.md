# AGT Screenshot Scanner

> **AI Disclosure:** This software was created using generative AI.

AGT Screenshot Scanner reads No Man's Sky discovery data from screenshots for the Alliance of Galactic Travellers. It
is in development: this version is the **app skeleton**, with the public page, its settings, the admin dashboard and
the installation, but not the scanner yet. The plan is in [`docs/PLAN.md`](docs/PLAN.md).

When it is done, players upload one screenshot at a time, and the app reads the text and portal glyphs on it: star
systems and planets first, later creatures and flora. Everything runs **in the player's browser**:

- **Screenshots never leave the device.** They are read by plain TypeScript in the browser and never uploaded or
  stored.
- **No sign-in.** Players have no accounts. Their discoveries can be kept in their own browser and exported in
  portable formats.
- **Little compute on the server.** It serves the app's files and the admin dashboard, and keeps only the admin
  account, the dashboard settings and its logs. It makes no outbound requests, and the browser loads only files the
  app serves.

The server runs completely locally, with **Docker Compose** or as a **systemd service** on Ubuntu/Debian: a Fastify
server with a SQLite database.

## Contents

- [Licence](#licence)
- [Installation](#installation)
- [First run](#first-run)
- [Configuration reference](#configuration-reference)
- [Admin dashboard](#admin-dashboard)
- [Backup & restore](#backup--restore)
- [Logs](#logs)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

## Licence

AGT Screenshot Scanner is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License](LICENSE) as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version (`AGPL-3.0-or-later`). It is distributed WITHOUT ANY WARRANTY; see the
licence for details.

**Source code for users (AGPL §13).** The footer of every page has a **Source code** link to the code the server
runs. The build writes it into the app from `repository.url` in `package.json` and the commit it was built from:

- with a commit (the `SOURCE_COMMIT` environment variable when it is set and not empty, otherwise the Git
  checkout's `HEAD`, used only when the app's directory is the top of the checkout and has no uncommitted changes):
  `<repository>/tree/<commit>`;
- without one: the release tag `<repository>/tree/vX.Y.Z` for a released version, otherwise the repository.

The Docker build has no `.git`, so build the image with `SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build`
(see [Installation](#installation)).

**Running a modified version.** If you change the code and let others use it over a network, the AGPL requires you
to offer them your modified source. Set `repository.url` in `package.json` to your own public repository, publish
your changes there, and build with `SOURCE_COMMIT` as above, so the link points at your code.

Every npm dependency has a licence compatible with the AGPL: `npm run check:licenses` (run in CI) fails on any
other. The bundled fonts are separate works under their own licences (see [Credits](#credits)).

## Installation

Choose one method: [Docker Compose](#docker-compose) (recommended) or a [local installation](#local-installation-ubuntudebian) on Ubuntu 24.04 LTS or Debian 12/13.

### Docker Compose

Requirements: Docker with the Compose plugin.

Installations run released versions. Replace `vX.Y.Z` below with the latest release from the [releases page](https://github.com/agtdarkshadow04/agt_screenshot_scanner/releases); never run `main` in production.

```bash
git clone https://github.com/agtdarkshadow04/agt_screenshot_scanner.git
cd agt_screenshot_scanner
git checkout vX.Y.Z
cp config.example.yaml config.yaml
cp .env.example .env
```

Edit `.env` and set a temporary `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` (see [First run](#first-run)). Edit `config.yaml` if you need anything other than the defaults; every key is optional.

```bash
SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build
docker compose up -d
```

`SOURCE_COMMIT` tells the build which commit it is made from, so the footer's **Source code** link points at exactly the code you run (see [Licence](#licence)). Without it, the link points at the release tag.

The app is served over plain HTTP on port 8085 of this host only: `http://localhost:8085/`. The admin dashboard is at `http://localhost:8085/admin`. To make it reachable from other machines, put a TLS proxy in front (see [TLS and reverse proxies](#tls-and-reverse-proxies)).

What `docker-compose.yml` sets up:

| Item | Details |
| --- | --- |
| Volume `screenshot-scanner-data` → `/app/data` | SQLite database (the admin account and the dashboard settings), the log store and automatic pre-restore backups. Survives restarts and image upgrades. |
| `./config.yaml` → `/app/config.yaml` | Mounted **read-only**. |
| `env_file: .env` | Secrets and bootstrap values only (`AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD`). |
| Port `127.0.0.1:8085` | One HTTP port, published on the host's loopback interface only. Inside the container the app listens on `0.0.0.0` (`AGT_SCREENSHOT_SCANNER_SERVER_HOST`, set by the `Dockerfile`). |
| Healthcheck | `GET /api/health`. |
| User | The container runs as the non-root `node` user with a read-only root filesystem. |

### Local installation (Ubuntu/Debian)

The app runs as a hardened systemd service under its own system user. Paths:

| Path | Contents |
| --- | --- |
| `/opt/agt-screenshot-scanner` | The code and the built app |
| `/etc/agt-screenshot-scanner/config.yaml` | Configuration |
| `/etc/agt-screenshot-scanner/.env` | Secrets and bootstrap values (`AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD`), readable only by root |
| `/var/lib/agt-screenshot-scanner` | Database, log store and automatic pre-restore backups (created by systemd) |

1. Install Node.js 26 from NodeSource, plus Git and the build tools for the SQLite driver:

   ```bash
   curl -fsSL https://deb.nodesource.com/setup_26.x -o /tmp/nodesource_setup.sh
   sudo -E bash /tmp/nodesource_setup.sh
   sudo apt-get install -y nodejs git build-essential python3
   ```

2. Create the system user, then download the latest release and build it. Replace `vX.Y.Z` with the latest release from the [releases page](https://github.com/agtdarkshadow04/agt_screenshot_scanner/releases):

   ```bash
   sudo useradd --system --home-dir /var/lib/agt-screenshot-scanner --shell /usr/sbin/nologin agt-screenshot-scanner
   sudo git clone https://github.com/agtdarkshadow04/agt_screenshot_scanner.git /opt/agt-screenshot-scanner
   sudo git -C /opt/agt-screenshot-scanner checkout vX.Y.Z
   cd /opt/agt-screenshot-scanner
   sudo npm ci
   sudo npm run build
   sudo npm prune --omit=dev
   ```

3. Create the configuration:

   ```bash
   sudo mkdir -p /etc/agt-screenshot-scanner
   sudo cp config.example.yaml /etc/agt-screenshot-scanner/config.yaml
   sudo cp .env.example /etc/agt-screenshot-scanner/.env
   sudo chmod 600 /etc/agt-screenshot-scanner/.env
   ```

   Edit `/etc/agt-screenshot-scanner/config.yaml` and set the data directory (the service can only write there):

   ```yaml
   storage:
     dataDir: /var/lib/agt-screenshot-scanner
   ```

   Edit `/etc/agt-screenshot-scanner/.env` and set a temporary `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` (see [First run](#first-run)).

4. Install and start the service:

   ```bash
   sudo cp deploy/agt-screenshot-scanner.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now agt-screenshot-scanner
   ```

The app is served over plain HTTP on port 8085, listening on `127.0.0.1` only: `http://localhost:8085/`, and the admin dashboard at `http://localhost:8085/admin`. To make it reachable from other machines, put a TLS proxy in front (see [TLS and reverse proxies](#tls-and-reverse-proxies)). Logs: `journalctl -u agt-screenshot-scanner`.

### TLS and reverse proxies

The app serves **plain HTTP only**, so by default it is reachable **only from the host it runs on**: a local installation listens on `127.0.0.1` (`server.host`), and Docker Compose publishes the port on `127.0.0.1` only. To serve it to other machines, put your own TLS-terminating reverse proxy (Caddy, nginx, Traefik, …) in front of it. Never expose the plain HTTP port itself: the admin password would cross the network unencrypted. If a login or setup request arrives over plain HTTP from another machine, the server log gets a `security` warning.

1. Install the proxy on the same host. [`deploy/Caddyfile.example`](deploy/Caddyfile.example) is a complete Caddy configuration, including automatic certificates; it proxies to `127.0.0.1:8085`.
2. Set `server.trustProxy` in `config.yaml` to the address the app sees the proxy connect from, so client IPs and HTTPS are detected: `127.0.0.1` for a local installation, or the Docker network's gateway or the proxy container's address/CIDR with Docker.
3. Keep `session.secureCookie: auto` (the default): the admin session cookie is then marked `Secure` for HTTPS requests.

Only if the proxy runs on **another machine**, make the app listen where that proxy can reach it: set `server.host` to that interface's address (local installation), or change the published address in `docker-compose.yml` (for example `"192.0.2.10:8085:8085"`, Docker). Then restrict that port to the proxy's address with a firewall.

### Upgrading

Every release is a `vX.Y.Z` tag; [`CHANGELOG.md`](CHANGELOG.md) lists what changed. A new major version (the first number) may need action from you; minor and patch versions never do.

1. Read the **Upgrade notes** in [`CHANGELOG.md`](CHANGELOG.md) for every version between yours and the new one. The dashboard header shows the version you run.
2. Download a backup (see [Backup & restore](#backup--restore)) and keep it until the new version works. You need it to roll back.
3. Check out the new release tag and rebuild. Database migrations run automatically at startup.

Docker Compose:

```bash
git fetch --tags
git checkout vX.Y.Z
SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build
docker compose up -d
```

Local installation:

```bash
cd /opt/agt-screenshot-scanner
sudo git fetch --tags
sudo git checkout vX.Y.Z
sudo npm ci
sudo npm run build
sudo npm prune --omit=dev
sudo systemctl restart agt-screenshot-scanner
```

### Rolling back

Downgrading in place is not supported: when the newer version has migrated the database, the previous version refuses to start (`Database schema version N is newer than this application supports`). To go back, run the previous release on a fresh database and restore the backup you took before the upgrade:

1. Stop the app, check out the previous release tag and move the database aside. The files are kept in `rollback/` in the data directory, so nothing is deleted.

   Docker Compose:

   ```bash
   docker compose down
   git checkout vX.Y.Z
   docker compose run --rm --no-deps --entrypoint sh screenshot-scanner -c 'mkdir -p /app/data/rollback && mv /app/data/agt-screenshot-scanner.sqlite* /app/data/rollback/'
   ```

   Local installation:

   ```bash
   sudo systemctl stop agt-screenshot-scanner
   cd /opt/agt-screenshot-scanner
   sudo git checkout vX.Y.Z
   sudo -u agt-screenshot-scanner sh -c 'mkdir -p /var/lib/agt-screenshot-scanner/rollback && mv /var/lib/agt-screenshot-scanner/agt-screenshot-scanner.sqlite* /var/lib/agt-screenshot-scanner/rollback/'
   ```

   If the error names the log store (`Log store schema version …`), move `logs.sqlite*` aside the same way.

2. Set `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` in `.env` again and rebuild and start the previous version: `SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build && docker compose up -d`, or `sudo npm ci && sudo npm run build && sudo npm prune --omit=dev && sudo systemctl start agt-screenshot-scanner`.
3. Create a temporary admin account at `/admin` (see [First run](#first-run)), then restore the backup under **Backup & restore → Restore** (see [Restore](#restore)). The restore brings back your settings and admin account.
4. Remove `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` from `.env` again and restart.

## First run

1. Set a temporary setup password in `.env` (`/etc/agt-screenshot-scanner/.env` for a local installation):

   ```dotenv
   AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD=some-long-random-value
   ```

2. Start the app and open `/admin`. Because no admin account exists yet, the dashboard shows a setup screen.
3. Enter the setup password, then choose the admin **username** (1–64 characters; surrounding spaces are removed) and a **new** admin password (12–1024 characters). The setup password does not become the admin password and cannot be reused as it.
4. **Remove `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` from `.env` and restart**: `docker compose up -d` with Docker, or `sudo systemctl restart agt-screenshot-scanner` for a local installation.

The setup password is used **only on first run**. Once the admin account exists it is ignored permanently and the setup endpoint is disabled, even if the variable is still set. While it is still set, the server logs a warning at every startup and the dashboard shows a reminder to remove it. If no admin exists and the variable is unset or empty, setup is refused with a message telling you to set it and restart.

There is exactly one admin account. Its password is stored only as a salted one-way scrypt hash; the plaintext is never stored or logged. The admin can change it under **Account**.

## Configuration reference

Configuration comes from three places:

- **`config.yaml`** (mounted read-only with Docker; `/etc/agt-screenshot-scanner/config.yaml` for a local installation) for everything that is not secret. It is validated at startup against a schema: an invalid value or an unknown key stops the server with an error naming the bad key. A missing file means "all defaults".
- **The process environment**, for the variables below only. `.env` holds the operator's secrets and bootstrap values; the others are set by the shipped `Dockerfile`, systemd unit or development tooling, and you change them only by editing those files.
- **Dashboard settings** for the keys in the second table below, unless `config.yaml` defines them.

| Variable | Set by | Purpose |
| --- | --- | --- |
| `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` | You, in `.env` | First-run setup only (see [First run](#first-run)). At most 1024 characters: while no admin exists, a longer value stops the server. |
| `AGT_SCREENSHOT_SCANNER_CONFIG_FILE` | `Dockerfile` / systemd unit | Path of `config.yaml` (default `./config.yaml`). |
| `AGT_SCREENSHOT_SCANNER_SERVER_HOST` | `Dockerfile` | Listen address when `server.host` is not in `config.yaml`. The Docker image sets `0.0.0.0`. |
| `AGT_SCREENSHOT_SCANNER_STATIC_DIR` | Development only | Override path to the built `dist/`. |
| `SOURCE_COMMIT` | You, at build time | The commit the **Source code** link points at (see [Licence](#licence)). Read by the build only, never by the server. |
| `NODE_ENV` | `Dockerfile` / systemd unit | `production`. |

`.env` is git-ignored and never included in backups. `config.example.yaml` documents every key with its default.

### Precedence: the config file always wins

Settings in the second table can also be changed in the dashboard (**Settings**). When `config.yaml` defines one of them:

- the dashboard shows it as read-only, marked "Set in the configuration file", and
- the API rejects any attempt to change it with `409`, for example: *"`site.title` is defined in the configuration file and cannot be changed from the dashboard."*

This is enforced on the server. No API path, migration, backup restore or bulk update can override a key defined in the config file.

### Config-file-only keys

| Key | Default | Description |
| --- | --- | --- |
| `server.host` | `127.0.0.1` | Listen address. When unset, `AGT_SCREENSHOT_SCANNER_SERVER_HOST` is used if set (`0.0.0.0` in the Docker image), else `127.0.0.1`, so a default installation is reachable from its own host only. See [TLS and reverse proxies](#tls-and-reverse-proxies). |
| `server.port` | `8085` | Listen port. |
| `server.trustProxy` | `false` | `true`, or the proxy's IP/CIDR (string or list), when behind a reverse proxy. |
| `server.logLevel` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `storage.dataDir` | `data` | Data directory, relative to the working directory (`/app` in Docker). |
| `storage.databaseFile` | `agt-screenshot-scanner.sqlite` | SQLite file, relative to `dataDir`. |
| `storage.backupsDir` | `backups` | Automatic pre-restore backups and temporary files, relative to `dataDir`. |
| `storage.logDatabaseFile` | `logs.sqlite` | Log store (server log and audit log), relative to `dataDir`. Never part of a backup. |
| `session.ttlHours` | `12` | Admin session lifetime. |
| `session.secureCookie` | `auto` | `auto` marks the cookie `Secure` for HTTPS requests; `true`/`false` force it. |
| `rateLimits.login` | `max: 10`, `windowMinutes: 15` | Admin sign-in and password-change attempts per client. |
| `rateLimits.setup` | `max: 10`, `windowMinutes: 15` | First-run setup attempts per client. |
| `rateLimits.adminUploads` | `max: 120`, `windowMinutes: 15` | Backup uploads (restore previews and restores) per client. |

### Keys that can also be set in the dashboard

| Key | Default | Description |
| --- | --- | --- |
| `site.title` | `AGT Screenshot Scanner` | Browser tab title. |
| `site.supportUrl` | `https://www.nms-agt.com/support` | Bug report / support link in the header. |
| `backup.maxZipBytes` | `209715200` | Maximum backup ZIP upload (200 MB). |
| `backup.maxUncompressedBytes` | `1073741824` | Maximum total uncompressed ZIP size (zip-bomb protection). |
| `backup.maxEntries` | `10000` | Maximum number of ZIP entries. |
| `logs.serverRetentionDays` | `30` | Days server log entries are kept (1–3650). |
| `logs.serverMaxEntries` | `100000` | Maximum number of server log entries (1000–10000000); the oldest are deleted first. |
| `logs.auditRetentionDays` | `365` | Days audit log entries are kept (30–3650). The minimum of 30 stops anyone from erasing recent history by shortening it. |
| `logs.auditMaxEntries` | `1000000` | Maximum number of audit log entries (10000–10000000); failed, denied and rate-limited entries are deleted before successful ones. |

## Admin dashboard

Open `/admin` and sign in. The dashboard has these tabs:

- **Settings**: the dashboard-editable keys above. Keys defined in `config.yaml` are read-only.
- **Server log**: warnings, errors and other events the server recorded by itself. A badge on the tab (red when there are errors) and a link in the header show new warnings and errors; opening the tab marks them as seen. See [Logs](#logs).
- **Audit log**: what the admin did, read-only. See [Logs](#logs).
- **Backup & restore**: see below.
- **Account**: change the admin password (other sessions are signed out).

The dashboard never sees players' screenshots or discoveries: they stay in each player's browser.

## Backup & restore

### Backup

**Backup & restore → Download backup** produces `agt-screenshot-scanner-backup-<timestamp>.zip` containing:

- `database.sqlite`: a consistent snapshot made with SQLite's online backup (admin sessions are removed): the admin account and the dashboard settings,
- `config.yaml`: the current file exactly as mounted,
- `manifest.json`: the backup format and its version, the app version, the database schema version, the creation time, and the size and SHA-256 checksum of every other file.

`.env` and the logs (`logs.sqlite`) are **never** included. The backup **does** contain the admin's password hash, so store it securely, and only restore backups made by an instance you trust. Players' discoveries are never in a backup: they stay in each player's browser.

The backup is consistent: while it is made, the app keeps serving pages and reads, and changes (a settings change, a password change) wait until the snapshot of the database is done. A change that is already running when you click **Download backup** finishes first and is in the backup. If a change is still running after 30 seconds, the backup is cancelled with "The server is busy. Try again." and nothing is affected; a change that waits more than 30 seconds for a backup gets "Maintenance in progress" and can simply be repeated. Only one backup or restore runs at a time; another one gets "A backup or restore is already running."

### Restore

Upload a backup under **Backup & restore → Restore** and review the preview. Before anything is replaced, the server checks the manifest (its exact format, a format version this app can read, safe file paths, and that it lists every file in the archive with the right checksum), that the archive is within the size limits, that the database passes `PRAGMA integrity_check` and has the expected schema (older schema versions are upgraded; newer ones are refused), and that the backup's admin password hash is valid. Confirming the restore uploads the file again, and all of these checks run again on that upload before anything changes.

While the restore runs, every API request gets `503` "Maintenance in progress" and the pages show a notice that retries automatically; `GET /api/health` answers `{ "status": "maintenance" }`, so Docker does not restart the container. The restore first waits up to 30 seconds for requests already in progress; if one is still running then, it is cancelled with "The server is busy. Try again." and nothing changes.

Restoring replaces the database and dashboard settings, **including the admin account**, and signs the admin out. An automatic backup of the current state is saved first to `backups/pre-restore-backup-<timestamp>.zip` in the data directory (`/app/data` with Docker, `/var/lib/agt-screenshot-scanner` for a local installation) and kept. The new database is then put in place, the current ones are set aside as `<name>.restore-old-<timestamp>`, and the restored data is migrated and checked (integrity, references, schema version and tables) before it is committed. If any of that fails, the set-aside files are put back and the restore reports "The restore failed and was rolled back. Nothing was changed."; your session stays valid. After a successful restore the set-aside files are deleted; any that cannot be deleted are listed in the result and the server log, for you to delete by hand (see [Troubleshooting](#leftover-restore-old-files)).

If even the rollback fails, the app stays in maintenance instead of serving data it cannot trust: see [A restore failed and the app stays in maintenance](#a-restore-failed-and-the-app-stays-in-maintenance). Dashboard settings in the backup for keys that `config.yaml` now defines are ignored and listed in the report. The server log and audit log are not changed by a restore, and the restore is recorded in the audit log.

### Restoring `config.yaml` by hand

The app **never restores `config.yaml`**: it is mounted read-only, and restoring it would let a backup override the config-file-wins rule. When a backup contains one, the preview says so, shows how it differs from the current file, and offers it for download. To use it:

```bash
unzip -p agt-screenshot-scanner-backup-<timestamp>.zip config.yaml > config.yaml
docker compose up -d --force-recreate
```

For a local installation:

```bash
sudo sh -c 'unzip -p agt-screenshot-scanner-backup-<timestamp>.zip config.yaml > /etc/agt-screenshot-scanner/config.yaml'
sudo systemctl restart agt-screenshot-scanner
```

## Logs

The app keeps two logs in their own SQLite file, `logs.sqlite` in the data directory (`storage.logDatabaseFile`), next to the main database. Both are shown in the admin dashboard with filters, paging and an entry detail view, and both can be exported as JSON Lines or CSV (**Export**; CSV cells that would start a spreadsheet formula are prefixed with `'`). Times are stored in UTC and shown in your chosen time zone.

| | Server log | Audit log |
| --- | --- | --- |
| Contains | What the server did by itself: startup (version, schema versions, listen address, configuration file or defaults), configuration warnings such as the `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` reminders, database migrations, log retention runs, unexpected errors (with the error message and stack) and shutdown | What the admin did: every change, sign-in and sign-out, first-run setup, password change, backup download, restore, log export, and every denied (401/403), rate-limited (429) or failed attempt |
| Levels / outcomes | `info`, `warn`, `error`, `fatal` (debug and trace lines go to stdout only) | `success`, `denied`, `rate_limited`, `failure` |
| Retention | `logs.serverRetentionDays` (30 days), `logs.serverMaxEntries` (100 000) | `logs.auditRetentionDays` (365 days, at least 30), `logs.auditMaxEntries` (1 000 000) |
| Admin can | Filter, search, export and **Clear log** | Filter, search and export. It cannot be edited or cleared |

Retention runs at startup and then hourly: it deletes entries older than the retention period, then the oldest entries above the cap. Each run that deletes something is recorded in the server log. The retention settings are in **Settings** (or `logs.*` in `config.yaml`), and changing them is itself audited.

Each audit entry records the actor (`admin` with the username, or `anonymous`), the action (the API's `operationId`, for example `updateSettings` or `login`), the route, the affected resource, the outcome, the HTTP status, a request ID and a short summary of the change: names and changed field names, the old and new value of changed settings, file sizes and report counts. Passwords, file contents and the values of fields that failed validation are never logged. Repeated failed attempts from the same client within a minute are merged into one entry with a count. When a request fails with an unexpected error, the audit entry and the server log entry share the same request ID. Access logs ("request completed") are not stored; the stdout log follows `server.logLevel` as before.

**Privacy.** The audit log never stores IP addresses. It stores a pseudonymous network identifier: a keyed hash (HMAC-SHA256, 16 hex characters) of the client address, with IPv6 addresses cut to their /64 network, and a key generated once and kept in the log store. The identifier lets you see that attempts came from the same network without revealing the address. Behind a reverse proxy, set `server.trustProxy` so the hash is of the visitor's address rather than the proxy's. The audit log also holds the admin username, for `logs.auditRetentionDays`. Players are never logged by name: they have no accounts, and scanning screenshots makes no request to the server.

Logs are **not** part of backups, and a restore leaves both logs untouched; the restore itself is recorded in the audit log.

## Development

Requirements: Node.js 26 LTS with npm 11.20 or newer (npm 11).

```bash
npm ci
npm run check        # lint + all tests + build
npm run dev:server   # API + built UI on http://localhost:8085 (uses ./config.yaml if present)
npm run dev          # Vite dev server with hot reload; proxies /api to port 8085
```

The browser tests need Chromium, which `npm ci` does not install. Install it once, with its system libraries, using the project's Playwright version:

```bash
npx playwright install --with-deps chromium
```

Then run `npm run test:e2e`. Failures leave a trace in `test-results/`; open it with `npx playwright show-trace`.

For local development, start the API with a setup password, for example `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD=dev-setup-password npm run dev:server`.

The app follows the [AGT Web Application Specification](docs/agt-webapp-spec.md) v8.1.0, a pinned copy from [`agtdarkshadow04/agt_webapp_specification`](https://github.com/agtdarkshadow04/agt_webapp_specification); [`AGENTS.md`](AGENTS.md) is the guide for AI coding agents. To contribute screenshots to the test corpus, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

**API:** the REST API is described by an OpenAPI 3.1 document generated from the route schemas and served at `/api/openapi.json`. Admin routes need the session cookie from `POST /api/admin/login`; state-changing admin, setup and login requests also need the header `x-agt-request: 1`.

| Command | Purpose |
| --- | --- |
| `npm run lint` | Strict TypeScript check of the client, server and tests. |
| `npm test` | Client tests (`src/lib/**/*.test.ts`, and `tests/corpus/*.test.ts`: the corpus harness and the reading pipeline on the screenshot fixtures in `tests/fixtures/screens/`) and server tests (`server/test/*.test.ts`, Fastify `inject()` with `node:test`). |
| `npm run build` | Builds the app (`dist/`) and the server bundle (`dist-server/`). |
| `npm run test:e2e` | Builds, then runs the Playwright browser tests (`tests/e2e/`) against the built server with a fresh data directory: first-run setup and sign-in, every dialog with the keyboard, axe WCAG 2.2 AA checks, no horizontal scroll from 300 px to 1180 px and at the 2× font scale. Not part of `check`, because it needs a browser. |
| `npm run test:corpus` | Runs the reading pipeline over every test screenshot of the [corpus](#test-corpus) and prints, per setup, screen type and field, how many were read correctly, wrongly or not at all. Fails on a missed target or a regression against `tests/corpus/baseline.json`; `npm run test:corpus -- --update` records new results, but never over a missed target or a regression. |
| `npm run train:classifier` | Retrains the screen type classifier (`src/lib/detect/classifierModel.json`) on the corpus checkout (`corpus/`, or `-- --corpus <dir>`; at the locked commit). Run it when the lock moves, and record the baseline after it. |
| `npm run cut:templates` | Cuts the portal glyph and coordinate character templates (`public/glyphs/templates.json`) out of the corpus checkout (same options), after reporting how they read with each system held out. Run it when the lock moves, and record the baseline after it. |
| `npm run train:recognizer` | Trains the text recognizer (`public/recognizer/model.json` and `model.bin`) on the corpus checkout (same options), after reporting how the text fields read with each system held out. Run it when the lock moves or a reader changes, and record the baseline after it. |
| `npm run check:licenses` | Checks that every package in `package-lock.json` has an AGPL-compatible licence. |
| `npm start` | Runs the built server. |

### Test corpus

The scanner is tested on a public corpus of real screenshots,
[`agtdarkshadow04/agt_screenshot_scanner_corpus`](https://github.com/agtdarkshadow04/agt_screenshot_scanner_corpus):
its contributors dedicated their own rights in them to the public domain (CC0 1.0); the game's interface, artwork and
text they show remain Hello Games' (No Man's Sky). `tests/corpus/corpus.lock` names the corpus commit the app is
tested against. Check it out into `corpus/` (ignored by Git) before `npm run test:corpus`:

```bash
git clone https://github.com/agtdarkshadow04/agt_screenshot_scanner_corpus.git corpus
```

```bash
git -C corpus checkout "$(cat tests/corpus/corpus.lock)"
```

`npm run test:corpus -- --corpus <dir>` reads a checkout elsewhere; it must be at the locked commit. CI checks the
corpus out the same way, with no credentials, and caches it per commit. A few screenshots per screen type and setup
are copied into `tests/fixtures/screens/` with their expected values, so `npm test` needs no checkout. A change that
reads more fields correctly records them with `npm run test:corpus -- --update`, in the same PR. `--update` compares
with the baseline it replaces first and records nothing when a target is missed or a screenshot reads worse; moving
the lock to a newer corpus commit records the baseline again, with `--accept-regressions` only where the corpus's
expected values changed.

## Troubleshooting

Start with the **Server log** tab in the admin dashboard: warnings and errors show there with their details, and the **Audit log** tab shows which requests failed or were denied (filter by outcome). If the app does not start at all, use the stdout log below.

### The server refuses to start

Read the log: `docker compose logs screenshot-scanner` with Docker, or `journalctl -u agt-screenshot-scanner` for a local installation. An invalid `config.yaml` is reported with the offending key, for example `Invalid config.yaml: server.prot: Unexpected property`. While no admin exists, an `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` longer than 1024 characters also stops the server: set a shorter value in `.env` and restart. While `restore-failed.json` exists in the data directory, the server refuses to start: see [A restore failed and the app stays in maintenance](#a-restore-failed-and-the-app-stays-in-maintenance).

### "Maintenance in progress"

A restore is running (or, for a single change, a backup took longer than 30 seconds). Pages show the notice and retry by themselves; wait a moment. `GET /api/health` answers `{ "status": "maintenance" }` meanwhile. If the notice never goes away, a restore failed: see below.

### A restore failed and the app stays in maintenance

If a restore fails and putting the previous data back fails too, the app keeps answering "Maintenance in progress", writes an error to the server log naming the pre-restore backup, and creates `restore-failed.json` in the data directory: `{ "preRestoreBackup": "<file name>", "failedAt": "<time>" }`.

**While the app is still running**, the admin who started the restore can repair it from the same browser session (until that session would have expired): open **Backup & restore**, choose a backup, preview it and restore it. The pre-restore backup named in the marker, in the `backups/` folder of the data directory, is the state before the failed restore; download it from the server first if you don't have a copy. This restore skips the automatic pre-restore backup, and if it succeeds, the marker is removed and the app returns to normal.

**Otherwise, recover by hand.** The server refuses to start while `restore-failed.json` exists. Put the pre-restore backup's database in place, then delete the marker. Local installation (replace `<file>` with the name in the marker):

```bash
sudo systemctl stop agt-screenshot-scanner
cd /var/lib/agt-screenshot-scanner
sudo mkdir broken && sudo sh -c 'mv agt-screenshot-scanner.sqlite* broken/ 2>/dev/null; true'
sudo unzip backups/<file> -d restored
sudo mv restored/database.sqlite agt-screenshot-scanner.sqlite
sudo rm -r restored
sudo chown agt-screenshot-scanner:agt-screenshot-scanner agt-screenshot-scanner.sqlite
sudo rm restore-failed.json
sudo systemctl start agt-screenshot-scanner
```

With Docker, the data is in the `screenshot-scanner-data` volume (its full name starts with the Compose project name: `docker volume ls | grep screenshot-scanner-data`). A throwaway `busybox` container does the same steps:

```bash
docker compose down
docker run --rm -v <project>_screenshot-scanner-data:/data busybox sh -c 'cd /data && mkdir broken && mv agt-screenshot-scanner.sqlite* broken/; unzip backups/<file> -d restored && mv restored/database.sqlite agt-screenshot-scanner.sqlite && rm -r restored && chown 1000:1000 agt-screenshot-scanner.sqlite && rm restore-failed.json'
docker compose up -d
```

Sign in, check the data, then delete the `broken` folder and any [leftover set-aside files](#leftover-restore-old-files).

### Leftover `.restore-old-` files

A restore sets the previous database aside as `agt-screenshot-scanner.sqlite.restore-old-<timestamp>` in the data directory, and deletes them once the restored data is live. If it could not delete them, the restore result and the server log list them. The app never deletes them later, because after a failed rollback they may hold the only copy of your data. Once you have checked the restored data, delete them by hand: `sudo rm -r /var/lib/agt-screenshot-scanner/*.restore-old-*` for a local installation, or `docker run --rm -v <project>_screenshot-scanner-data:/data busybox sh -c 'rm -r /data/*.restore-old-*'` with Docker.

### The app can't be reached from another machine

That is the default: the app is reachable only from the host it runs on, because it serves plain HTTP. Put a TLS proxy in front of it as described in [TLS and reverse proxies](#tls-and-reverse-proxies).

### Setup says AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD is not set

Set it in `.env` and restart so the app picks it up: `docker compose up -d` with Docker, or `sudo systemctl restart agt-screenshot-scanner` for a local installation.

### I am locked out of the admin account

Restore a backup that contains a known admin account. Otherwise stop the app, open the database (in the `screenshot-scanner-data` volume with Docker, or `/var/lib/agt-screenshot-scanner/agt-screenshot-scanner.sqlite` for a local installation) with the `sqlite3` command-line tool and run `DELETE FROM admin; DELETE FROM sessions;`, then set `AGT_SCREENSHOT_SCANNER_SETUP_PASSWORD` and start the app again to run first-run setup.

### Requests are rejected with "Too many requests"

Sign-ins, setup attempts and backup uploads are rate limited per client. Wait for the time given in the message, or raise the limits under `rateLimits` in `config.yaml`. Behind a reverse proxy, set `server.trustProxy`; otherwise every visitor appears to come from the proxy's address and shares one limit.

### HTTPS, the admin cookie or client IPs behave wrongly behind a proxy

Set `server.trustProxy` to `true` or to the proxy's address, so the app sees the real client IP and that the request used HTTPS. With `session.secureCookie: auto`, the admin cookie is then marked `Secure` for HTTPS requests. If you can't sign in over plain HTTP, check that `session.secureCookie` is not forced to `true`.

## Credits

The app bundles these fonts unmodified (`public/` and `public/fonts/`), the glyph templates (`public/glyphs/`) and the text recognizer's model (`public/recognizer/`), with their licence files where the licence requires one. The AGT logo is © Alliance of Galactic Travellers, all rights reserved, and is used only in AGT apps.

- **NMS Futura** (`NMSFuturaProBook_Kerned.ttf`), the interface font. By No Man's Sky Community Developers & Designers (NMSCD), designer Blend3rman; licence notice © 2020 Hector Javier Gonzalez Rivera. The original game typeface is by Hello Games (No Man's Sky). Licence: [SIL Open Font License 1.1](public/fonts/NMSFuturaProBook-OFL.txt). Source: [NMSCD/No-Mans-Sky-Universal-Font](https://github.com/NMSCD/No-Mans-Sky-Universal-Font/blob/master/assets/font/NMSFuturaProBook_Kerned/Web-TT/NMSFuturaProBook_Kerned.ttf).
- **NMS Glyphs Mono** (`NMS-Glyphs-Mono-fixed2026.ttf`), the portal glyphs (UI-14), bundled for showing the portal addresses the scanner will read. © 2017 Hello Games & Stephan van der Feest; portal glyph designs by Hello Games (No Man's Sky). Licence: [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Source: [No Man's Sky Wiki: File:NMS-Glyphs-Mono.ttf](https://nms.miraheze.org/wiki/File:NMS-Glyphs-Mono.ttf). It is used unmodified and only non-commercially. The font is not free software: it is a separate work that keeps its own licence, and the AGPL does not apply to it.
- **Glyph and character templates** (`glyphs/templates.json`), what the scanner compares portal glyphs and coordinates with. Cut from the [test corpus](#test-corpus)'s screenshots; the contributors' rights in them are dedicated to the public domain ([CC0 1.0](public/glyphs/LICENSE)), and the portal glyph designs and the game's typeface they show are Hello Games' (No Man's Sky). A separate file, fetched at run time and never bundled with the AGPL code.
- **Text recognizer model** (`recognizer/model.json`, `recognizer/model.bin`), the small network that reads the game's text. Trained on the [test corpus](#test-corpus)'s screenshots; the contributors' rights in it are dedicated to the public domain ([CC0 1.0](public/recognizer/LICENSE)), and the game's typeface it was trained on is Hello Games' (No Man's Sky). Separate files, fetched at run time and never bundled with the AGPL code.
- **Twemoji Country Flags** (`TwemojiCountryFlags.woff2`), the flags in the language picker. Flag artwork by Twitter, Inc. and other contributors (Twemoji), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); font packaging © 2022 TalkJS, MIT licence ([licence file](public/fonts/TwemojiCountryFlags-LICENSE.md)). Source: [talkjs/country-flag-emoji-polyfill](https://github.com/talkjs/country-flag-emoji-polyfill) 0.1.10.
