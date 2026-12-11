# QA harness

Uses the app the way real people do, against the built apps and a throwaway database:

- **API suite** (`api-suite.mjs`): HTTP and live-socket checks covering accounts, invitations, permissions, tenant isolation, bad input, paging, time zones.
- **Browser suite** (`ui-suite.mjs`): real Chrome. Two people chatting and calling, phone and tablet screens, live boards, document conflicts and drafts, the API failing, time zones, the admin console.

## Setup

```bash
cd qa
npm install
```

You also need `psql` and Chrome (set `QA_CHROME` if it isn't at `/usr/bin/google-chrome-stable`).

## Running

`QA_DATABASE_URL` must point at a database whose name ends in `_test`; the runner refuses anything else.

```bash
export QA_DATABASE_URL=postgresql://user:pass@localhost:5432/nannex_qa_test

node run.mjs --fresh --build   # recreate the database, build all three apps, run everything
node run.mjs                   # run again with the same database and builds
node run.mjs --only=api        # API suite only
node run.mjs --only=ui         # browser suite only
```

- `--fresh` **drops and recreates** the `QA_DATABASE_URL` database.
- `--build` builds with the URLs below compiled in. Builds made for another API URL won't work here, so build again before `--only=ui` if you built for something else. It also overwrites each app's `dist` or `.next`.

The servers listen on ports 3100 (app), 3101 (API), 3102 (admin) and 3103 (a copy of the app that can't reach the API from the server side); change them with `QA_APP_URL`, `QA_API_URL`, `QA_ADMIN_URL` and `QA_OUTAGE_APP_URL`.

## What it does to your machine

The servers get a clean environment and start outside the app folders, so `backend/.env` and its storage and mail credentials are never loaded. Uploads go to a temporary folder. Emails aren't sent: the API prints them, and the suites read the links from that output.

The API runs with `NODE_ENV=development` so that local uploads and printed emails work. The web apps run in production mode. Sign-in limits are per address, so `TRUST_PROXY=true` is set and each simulated person sends their own `X-Forwarded-For`.

## Results

The exit code is 0 only if every check passes. `results/latest.json` has every check; `results/screens/` has phone and tablet screenshots of each page, worth a look since the checks can't judge how a page looks. Server logs are kept in a temporary folder (the path is printed) only when something fails.

## Historical database recovery and HTTP measurement

Build the backend before running these cases. Use a disposable local PostgreSQL cluster.

- Set `QA_RECOVERY_DATABASE_URL` to the loopback PostgreSQL maintenance connection ending in `/postgres`, then run `node qa/verify-legacy-recovery.mjs` from the repository root. It creates two randomized test databases, verifies a populated 0003 upgrade and a dump/restore restart, then drops only those databases.
- Set `QA_DATABASE_URL` to a disposable loopback database ending in `_test` and run `node qa/run.mjs --only=performance`. This mode starts the built API, adds an isolated workspace with 10,000 synthetic tasks, and writes `performance.json` under `QA_RESULTS_DIR`. The fixture remains in the benchmark database for inspection.

## Focused cross-browser account checks

Use existing QA builds compiled for the local QA URLs and a disposable database. Install the browser build pinned by `playwright-core` into a writable directory, then run the same account and server-rendered dashboard scenarios.

```bash
cd qa
export PLAYWRIGHT_BROWSERS_PATH=/tmp/workspace-qa-browsers
node node_modules/playwright-core/cli.js install firefox webkit
QA_BROWSER=firefox QA_UI_GROUP=account node run.mjs --only=ui
QA_BROWSER=webkit QA_UI_GROUP=account node run.mjs --only=ui
```

If using an already extracted browser pinned by this Playwright version, set `QA_BROWSER_EXECUTABLE` to its executable. The account group exercises registration, email verification, sign-in, invitations, password-change rejection and dashboard outage recovery. The default run still exercises the full Chromium suite, including its media fixtures. Use a supported Playwright Linux environment, such as its version-matched container, when the host lacks the WebKit runtime libraries.

Set `QA_BENCHMARK_TASKS` to select 100 through 100,000 synthetic records. Set `QA_ROADMAP_BENCHMARK_ONLY=1` to compare only the legacy Dashboard, paged Dashboard and next-page reads. Use `QA_BENCHMARK_ROLE=member` for the restricted viewer fixture. The report includes per-field JSON sizes and an offline gzip estimate.

Set `QA_UI_GROUP=roadmap` for the focused pagination, filter, keyboard and remote move workflow. To run WebKit on a compatible Linux CI worker, use the `mcr.microsoft.com/playwright:v1.55.0-noble` image with the repository's lockfile installs and a disposable PostgreSQL cluster reachable from the runner. Build with the local QA URLs and run `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright QA_BROWSER=webkit QA_UI_GROUP=roadmap QA_DATABASE_URL="$DISPOSABLE_DATABASE_URL" node qa/run.mjs --build --only=ui` from the repository root. The current CachyOS host could not launch the downloaded Ubuntu fallback because it requires `libicudata.so.66`.

Phase 5 adds the focused calendar browser group. Run it with QA_UI_GROUP=calendar and the same isolated QA_DATABASE_URL. The account group also checks logout retry and verifies revocation at the API while another session remains authorized.

To compare the old all-dates Dashboard with the scoped agenda, set QA_BENCHMARK_DATED=1, QA_BENCHMARK_CALENDAR=1, QA_ROADMAP_BENCHMARK_ONLY=1 and QA_BENCHMARK_TASKS=10000 before running the performance mode. Add QA_BENCHMARK_DENSE_DAY=1 for the 2,500-deadline single-day case.

## Authentication partition and cutover rehearsal

Run the directional PostgreSQL relay regressions from the backend with a disposable loopback DATABASE_URL and isolated JWT secret.

```bash
npm run test:e2e -- --runInBand --detectOpenHandles -t 'silent PostgreSQL TCP partition'
```

For the cutover, build the current backend. Set QA_RECOVERY_DATABASE_URL to a disposable loopback PostgreSQL maintenance connection. An optional QA_LEGACY_API_ENTRY points to a built pre-session backend entry file. With it, the harness restores the pre-session backup, signs in and opens a socket on the old API, verifies it is shut down, injects a migration failure, applies the real migrations, and verifies legacy token rejection and two-replica session behavior.

```bash
QA_LEGACY_API_ENTRY="$LEGACY_ENTRY" QA_RECOVERY_DATABASE_URL="$DISPOSABLE_MAINTENANCE_URL" node qa/verify-legacy-recovery.mjs
```

Set `QA_UI_GROUP=operator` to run the isolated operator logout and session replacement scenarios. The fixture holds successful directory and write responses across logout, then tests a held directory and sign-in response during a later operator sign-in. Run with Chromium and with `QA_BROWSER=firefox`, using separate disposable databases ending in `_test`. On a runner where Turbopack cannot bind its worker socket, build the admin application with `npm run build -- --webpack` and the same public QA URLs, then run the QA runner without `--build` once the other standalone builds are present.

Set `QA_UI_GROUP=verification` to exercise the email verification page on Chromium or Firefox. The fixture covers link expiry and replay, interrupted and stalled requests, persisted verification, keyboard navigation, and the 320 px layout. Set `QA_UI_GROUP=board-access` to exercise live board privacy changes for an already viewing restricted member.

Set `QA_UI_GROUP=recovery` for the password recovery timeout, retry, privacy, and responsive checks. Set `QA_UI_GROUP=reset` for the password reset byte limits, interrupted request and session revocation checks.

Run Jest with explicit disposable database and test JWT configuration. Test-mode application startup skips the backend env file. Launch migrations from a clean directory using the explicit disposable database URL. The meeting upload fixture requires the local development upload URL and checks the route before uploading.

Set `QA_UI_GROUP=login-controls` for the focused sign-in labels, password visibility, duplicate submission, interrupted request, and session-only persistence checks.

For individual account page checks, use `QA_UI_GROUP=registration-controls`, `QA_UI_GROUP=invite-controls`, or `QA_UI_GROUP=settings-controls` with separate disposable databases for Chromium and Firefox. The settings group checks replacement credentials across two tabs, confirmation through the local mailbox, account deletion, profile changes and notification preferences. Use `settings-password` or `settings-email` to run only that form.

Use `QA_UI_GROUP=account-notices` for the shared reminder, profile disclosure and invitation notice workflow. Use `QA_UI_GROUP=dashboard-controls` for the roadmap, calendar, role-specific metrics and workspace-switch journeys. Use `QA_UI_GROUP=dashboard-recovery` to isolate the server-rendered outage and recovery journey. Its loopback fixture switches the upstream while the same browser tab and application processes remain active. `QA_UI_GROUP=workspace-settings` covers workspace role/member/invitation mutations, team creation, ownership transfer, and held-response isolation between workspaces.
