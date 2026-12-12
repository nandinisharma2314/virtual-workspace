# Production audit

## Current page-completion checkpoint — 2026-12-12

The latest page ledger is **15/29 locally accepted**, **14 locally incomplete**, and **0 fully release-verified**. `/boards` passed 30/30 route checks against a fresh disposable PostgreSQL cluster; it includes persisted board/column/task outcomes, restricted-role denial, failure recovery, nine viewport widths and five WCAG 2.2 A/AA scans. `/projects/:id` and `/reports` remain locally accepted on their recorded evidence. Firefox/WebKit execution, broader release accessibility assessment, staging/provider verification and deployment gates remain open. See the page matrix and progress log. Historical phase counts below are not current totals.
The next locally incomplete page is `/sprints`.

## Phase 7 delivery boundary and active authentication

- Protected socket delivery now checks durable session and authorization state in batches. All tested post-logout probes were withheld across the three PostgreSQL partition directions. Delivery authorized before a concurrent revocation commits may already be in flight. The workspace-wide invalidation identifier scope remains under review. [Security evidence](docs/audit/SECURITY_AUDIT.md)
- Migration 0011 adds one table, bringing the database inventory to 33. The routing inventory remains 151 HTTP handlers and 20 socket events. Older replicas must stop serving WebSockets before upgraded ingress opens. [Deployment runbook](DEPLOYMENT.md)
- The workspace reacts to active access-token and durable session expiry without reload. Operator guards revalidate restored pages and synchronize same-session logout across tabs. Continued verification is recorded in the page functionality matrix. [Acceptance evidence](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md)
- All 29 pages remain partially verified. Zero pages are locally accepted, blocked only by external gates or fully release-verified. [Continuation checkpoint](docs/audit/PROGRESS.md)

## Phase 6 security and authentication acceptance

- Directional PostgreSQL blackholes triggered bounded fail-closed behavior. Across all observed checkpoints, the largest socket cutoff was 8.713 seconds. In the final directional runs, the largest cutoff was 8.674 seconds, the latest test delivery after fault onset was 8.439 seconds, and valid access recovered within 2.445 seconds. One replica restarted during the fault. Session checks and health return 503 when the database cannot be verified. [Partition evidence](docs/audit/SECURITY_AUDIT.md)
- The isolated 0010 rehearsal exercised a tracked pre-session runtime and two upgraded replicas, restored a pre-cutover backup, and verified transactional rollback of an injected migration error. The exact migration-0009 release artifact and staging reverse proxy remain open. [Cutover and recovery runbook](DEPLOYMENT.md)
- Chromium and Firefox verified recovery retry, resend, keyboard reset, token replacement, session revocation and operator sign-out. All 16 controls in the scoped recovery, reset and operator sign-out inventory were exercised in both browsers. The inventory remains 29 pages, 30 feature groups, 151 HTTP handlers, 20 socket events and 32 tables. All 29 pages remain partial, with zero local functional acceptances and zero release-verified pages. [Page controls](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md)
- All three builds, lint and TypeScript checks passed. There were 13 passing unit tests, 79 PostgreSQL integration tests, 424 API and Chromium checks, and 53 final focused account checks in each of Chromium and Firefox. The separate live API rerun passed 200 checks. WebKit, complete accessibility and staging verification remain open. [Verification](docs/audit/TEST_COVERAGE_REPORT.md) · [Checkpoint](docs/audit/PROGRESS.md)

## Phase 5 durable authentication and scoped calendar

- New durable PostgreSQL sessions enforce expiry and revocation during HTTP and socket admission. One refresh per generation succeeds. Server-side logout revokes a single session and all its bearer generations. Tests cover concurrent refresh, logout racing refresh, password change, replica restart, listener termination, a missed notification and a stalled reconciliation query. Older verifiers cannot enforce the new session state. Migration 0010 requires a coordinated cutover and sign-in for legacy credentials. [Security audit](docs/audit/SECURITY_AUDIT.md)
- The Dashboard now requests a bounded selected-day calendar agenda. Against 10,000 tasks with 2,500 deadlines, the prior paged Dashboard used 441,541 bytes at 136.75 ms P95. The new initial view used 6,816 bytes at 76.14 ms P95. The separate day request measured 17.43 ms P95. On the dense day, the agenda returned 20 events with continuation at 24.33 ms P95. The legacy response remains available under an authenticated per-user rate limit. [Performance report](docs/audit/PERFORMANCE_REPORT.md)
- All three lint, TypeScript and build checks passed, along with 13 unit and 74 integration tests. The full API and Chromium harness passed 414 checks. Focused Firefox passed all 26 account checks and 4 calendar checks. The populated 0003 upgrade through 0010 and backup restoration passed. There are 151 HTTP handlers and 32 application tables. Page acceptance remains 0 fully verified and 29 partial. Full accessibility, WebKit and staging remain open. [Verification](docs/audit/TEST_COVERAGE_REPORT.md) · [Progress](docs/audit/PROGRESS.md)

## Phase 4 dashboard scalability and reliability

- The Dashboard now loads up to 20 cards per roadmap column, with full authorized totals and per-column continuations. The legacy Dashboard response remains available. The UI supports retry, title search across all authorized matching tasks and bounded refresh after task changes.
- At 10,000 tasks, the roadmap accounted for 1,139,234 bytes of the 1,141,041-byte legacy response. The paired owner comparison went from **692.67 ms to 89.04 ms P95** and **1,141,041 to 6,107 bytes**, with zero errors. The restricted viewer measured 114.20 ms P95. The owner comparison ranged from 100 to 100,000 tasks. The 2,500-deadline fixture still used 441,358 bytes, mostly calendar JSON. That payload and the 100,000-task tail remain open. [Performance report](docs/audit/PERFORMANCE_REPORT.md)
- The PostgreSQL suite passed 70 tests, including roadmap pagination, tenant isolation and socket listener recovery. Terminating a second instance's subscription closed both sockets, then fresh admission denied the suspended account. Server-side logout, silent partitions and rolling deployment remain open. [Security audit](docs/audit/SECURITY_AUDIT.md)
- The inventory now tracks 149 HTTP handlers. Page acceptance remains **0 fully verified and 29 partially verified**. The Dashboard controls gained keyboard, failure/retry and two-session move coverage. Full accessibility, WebKit and staging providers remain open. [Verification evidence](docs/audit/TEST_COVERAGE_REPORT.md) · [Execution checkpoint](docs/audit/PROGRESS.md)

## Phase 3 targeted hardening

- **Backend lint** passed with zero errors and warnings, down from 183 errors and 3 warnings. Backend TypeScript, production build, 13 unit tests and 68 isolated PostgreSQL integration tests passed. [Verification evidence](docs/audit/TEST_COVERAGE_REPORT.md)
- **Realtime revocation** now reaches each subscribed backend through PostgreSQL. The two-instance regression verified that workspace removal disconnected two tabs on the second instance and that suspension prevented HTTP requests and socket reconnects there. Legacy migration 0003 upgraded through 0009, restored and started. Stateful logout, distributed event delivery and the remaining authorization-change and failure scenarios are still open. [Security audit](docs/audit/SECURITY_AUDIT.md)
- **Dashboard** moves workload counting into PostgreSQL and fetches only dated records for the workspace calendar query. At 10,000 tasks and four concurrent clients, the comparison measured 962.58 ms before and 751.41 ms after at P95, with zero errors and approximately 1.14 MB per response. The previous audit measured 740.34 ms. Initial payload and latency targets remain open. [Performance report](docs/audit/PERFORMANCE_REPORT.md)
- **Browser and page verification.** The API and Chromium suite passed 401 checks. The focused Firefox account suite passed 23 checks. WebKit could not load the required ICU library on this host. Page acceptance remains at 0 fully verified and 29 partially verified. The other release gates require explicit logout revocation, broader multi-instance tests, a paged dashboard roadmap, control-level accessibility and cross-browser checks, and staging provider evidence. [Next tasks](docs/audit/PROGRESS.md) · [Release gates](docs/audit/PRODUCTION_READINESS.md)

## Phase 2 functional verification and hardening

The discovered inventory remains at **29 pages, 30 feature groups, 148 HTTP handlers, 20 socket events and 31 tables**. The “all pages partial” statement in the original audit is a historical baseline and is superseded by the current 10 accepted / 19 locally incomplete page ledger above. Specific browser engines and release activities remain blocked. See the [page functionality matrix](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md), [cross-module results](docs/audit/CROSS_MODULE_CONSISTENCY_MATRIX.md) and [execution checkpoints](docs/audit/PROGRESS.md).

- Task writes now commit activity history before broadcasting. Concurrent completion records one transition. Status changes align compatible board columns. Project totals respect task visibility, and open project views receive create, edit and delete updates.
- Backend lint fell from **553 errors and 117 warnings to 183 errors and 3 warnings**, with zero application-source diagnostics. The remaining diagnostics are unsafe test response handling. The full backend lint gate stays open.
- **13 unit, 66 integration and 401 API/Chrome checks passed.** All three apps built. Frontend lint and TypeScript passed. Three added Chrome checks verify remote task changes in an open project List.
- A populated migration **0003** fixture upgraded through the current migrations. PostgreSQL dump and restore preserved the expected records and migration ledger, and the restored API returned a healthy database status.
- The HTTP benchmark exercised 160 measured reads across four routes with four concurrent clients and 10,000 synthetic tasks. No responses failed correctness checks. Dashboard P95 was 740.34 ms and about 1.13 MB per response. Paged task-list P95 was 30.59 ms. [Benchmark methods and results](docs/audit/PERFORMANCE_REPORT.md)

**Acceptance remains open.** Backend test lint, complete per-control and role verification, cross-engine and accessibility testing, multi-instance socket revocation, staging provider validation and production performance are outstanding. No production credentials, data or services were used. [Verification evidence](docs/audit/TEST_COVERAGE_REPORT.md) · [Release gates](docs/audit/PRODUCTION_READINESS.md)

## Comprehensive review update

Nannex consists of a Next.js workspace application, a separate Next.js operator console and a NestJS API using Drizzle, PostgreSQL and Socket.IO. The API also coordinates signed file storage, mail and WebRTC signalling. No independent worker or scheduler was found.

| Census | Count |
| --- | ---: |
| Customer and operator pages | 29 |
| Feature groups | 30 |
| HTTP handler declarations | 148 |
| Incoming socket application events | 20 |
| Application tables | 31 |
| Named access categories | 7 across platform, workspace and ownership |
| Grouped findings | 12 |
| Resolved or mitigated findings | 5 P1 and 1 P2 |
| Open or partial findings | 2 P1, 3 P2 and 1 P3 |
| Edge case groups | 17 |
| Pages fully verified against all requested criteria | 0 |
| Pages partially verified | 29 |

The [page inventory](docs/audit/PAGE_INVENTORY.md), [traceability matrix](docs/audit/FEATURE_TRACEABILITY_MATRIX.md), [API inventory](docs/audit/API_INVENTORY.md), [database inventory](docs/audit/DATABASE_INVENTORY.md) and [role matrix](docs/audit/ROLE_PERMISSION_MATRIX.md) provide the detailed mapping. [Findings](docs/audit/AUDIT_FINDINGS.md) distinguish reproduced defects, advisories and open deployment risks. [Page verification](docs/audit/PAGE_VERIFICATION_REPORT.md) and [edge cases](docs/audit/EDGE_CASE_MATRIX.md) show the evidence and coverage gaps.

The new implementation enforces socket expiry and origin validation, makes invitation transitions and email verification conditional and atomic, and replaces the signup count with a bounded lookup under the existing advisory lock. The signup query dropped from 77.844 ms to 0.171 ms in one synthetic 250,000-row run. Indexed file, document and chat behavior from the prior audit is preserved. Targeted security updates reduced the npm runtime advisory count to zero in the audited application and QA packages. The full scan also reports zero high or critical entries, with moderate development advisories recorded separately.

**Release assessment.** This repository has useful regression evidence and improved security and integrity. Public release still requires controlled platform administrator bootstrap, production provider checks, multi-instance revocation testing and a plan for backend lint debt. The review did not verify every control, browser engine, viewport, or concurrency scenario. [Verification](docs/audit/TEST_COVERAGE_REPORT.md) · [Security](docs/audit/SECURITY_AUDIT.md) · [Performance](docs/audit/PERFORMANCE_REPORT.md) · [Deployment and rollback](docs/audit/PRODUCTION_READINESS.md) · [Progress](docs/audit/PROGRESS.md)

**Latest verification.** 13 unit tests, 65 integration tests and 398 API and Chrome assertions passed. All three applications built. Frontend and operator ESLint and TypeScript passed. Backend TypeScript passed through its production build. Backend lint failed with 553 errors and 117 warnings on the captured run. Fresh isolated migration and startup succeeded. The current repair batch adds no database migration.

## Prior audit baseline

The audit covered the NestJS API, PostgreSQL schema and migrations, Next.js frontend, and admin panel. Database verification used disposable local PostgreSQL databases and synthetic fixtures. No production records or credentials were changed. Existing worktree changes were preserved.

## Changes and findings

| Area | Finding | Change or status |
| --- | --- | --- |
| File and document inventory | Workspace lists were unbounded and ordered by a nonunique timestamp. Project details fetched an entire file list to display five entries. | Both APIs now use timestamp and ID keyset pagination. Four indexes match workspace-wide and project-specific sort orders. File indexes exclude conversation attachments. Project details requests five records. |
| Workspace access | The permission resolver made two queries per check, and joined the role by ID without also matching its workspace. | One joined query resolves the workspace and active membership. The role join includes workspace ID so a malformed legacy cross-workspace role reference cannot confer permissions. |
| Membership validation | Attendee and project-member validation resolved permissions separately for each user. Account deletion previews counted members separately for each workspace. | Set-based membership validation preserves the owner exception. One grouped query returns counts for all owned workspaces. |
| Sign-in and recovery | Case-insensitive email lookup and token lookup had no corresponding indexes. Two concurrent password resets could both update the account after reading the same token. | Added a nonunique email expression index and partial token indexes. Updates verify and consume the reset token in the same statement. |
| Concurrent editing | Document updates checked the version before issuing an unconditional write. | The update now matches the submitted version in the SQL predicate. Version timestamps advance even for writes within the same millisecond. Competing saves receive the current document with HTTP 409. Legacy clients can still save without a version. |
| Browser authentication | A string-prefix check could classify another origin as the API. Late session refreshes and stale 401 responses could overwrite a newer browser session. | Fetch auth uses an exact origin and API path boundary. Session changes are limited to the token that initiated the request. HTTPS session cookies include `Secure`. Login redirects are checked against the current origin. |
| HTTP and SQL review | API mutations use bearer credentials and CORS filters browser origins. Reviewed pagination and lookup queries use bound values. | Production CORS no longer implicitly allows development localhost origins. CSV exports neutralize formula-like text. Cookie and socket risks remain below. |
| Database lifecycle | The application already shut down its pool through the Nest lifecycle, but the pool had no idle-client error handler or explicit connection timeout. | Added an idle-client error handler and a five-second connection timeout. Integration tests with open-handle detection completed without reported handles. |
| Rendering and API traffic | The dashboard fetched independent resources in series. Chat calling, the emoji picker, and the Gantt view were eagerly imported. | Dashboard requests run in parallel. The three client features load on demand. File and document requests triggered by workspace or project changes can be aborted. The video blur model loads on demand and media tracks, animation frames, and model resources are released when no longer needed. |
| Frontend lint | The starting count was 202 errors and 49 warnings. | Added API-specific types, removed unused bindings, corrected JSX, and refactored several state and effect patterns without changing the lint configuration. See verification for the final count. |

## API contract and rollout

`GET /files` and `GET /documents` accept `limit` from 1 to 100, optional `projectId`, and an opaque `cursor`. The default page size is 50. The body remains an array and the `X-Next-Cursor` response header is present only when another page exists. Clients must repeat their workspace and project filters when passing the cursor. PostgreSQL timestamp precision is preserved in the cursor even though JSON dates use milliseconds.

Migrations `0007` and `0008` add indexes without rewriting rows or introducing new uniqueness constraints. Both an isolated fresh install and an upgrade from a populated database were exercised. Ordinary index builds can block writes on their tables. A deployment with large tables needs an approved maintenance window or a separately managed online index build. Deploy pagination-aware clients with the API because older callers that perform one list request see only the first page.

## Reproducible performance benchmark

Run against a disposable PostgreSQL database. The script creates only temporary fixtures and rolls back at the end.

```sh
psql -X "$AUDIT_DATABASE_URL" -f qa/pagination-benchmark.sql
```

One local run used PostgreSQL 18 and 250,000 generated file rows. The selected workspace had 100,000 visible rows. These are database execution times on synthetic data.

| Query | Rows visited by the main scan | Execution |
| --- | ---: | ---: |
| Previous unbounded workspace list | 100,000 visible rows | 84.296 ms |
| Indexed offset page at offset 80,000 | 80,051 rows | 22.678 ms |
| Same page using the keyset cursor | 51 rows | 0.114 ms |

The same script measured the channel preview query on 200,000 synthetic messages. It went from 38.742 ms and 30,000 matching rows to 0.138 ms and one indexed row per channel. Production latency and write overhead from additional indexes have not been measured.

The production chat route manifest lists seven entry JavaScript files totaling 558,716 uncompressed bytes. Video overlay code was absent from those entry files. TensorFlow and its WebGL backend are dynamically imported on blur activation. This is a build inspection. Browser transfer sizes and a clean pre-change bundle baseline were not measured.

## Verification

Backend verification passed 13 unit tests and 60 integration tests against disposable PostgreSQL. Integration coverage includes scoped paging, timestamp ties at PostgreSQL microsecond precision, attachment exclusion, malformed paging input, document compare-and-set, single-use password resets, authentication, and tenant and permission checks. The last integration run enabled Jest open-handle detection. Frontend ESLint completed with zero errors and zero warnings, down from 202 and 49. All three TypeScript checks and admin lint passed. Production builds completed for all three apps. The QA harness passed 397 of 397 checks, with 198 API and 199 Chrome checks. The QA run preceded the final document timestamp validation change, which has its own integration assertion.

Run integration tests from a directory outside the backend so the Nest config loader cannot read the developer storage or mail configuration. The connection string must point at a migrated disposable database with a name ending in `_test`.

```sh
REPO="$PWD"
(cd /tmp && env -i PATH="$PATH" DATABASE_URL="$AUDIT_DATABASE_URL" JWT_SECRET=audit-test-only \
  "$REPO/backend/node_modules/.bin/jest" --config "$REPO/backend/test/jest-e2e.json" \
  --runInBand --detectOpenHandles)
```

For full API and browser regression against the isolated database, use the existing harness with its results directed outside the checkout.

```sh
QA_DATABASE_URL="$AUDIT_DATABASE_URL" QA_RESULTS_DIR=/tmp/workspace-audit-results \
  node qa/run.mjs --build
```

## Remaining risks

- **Session architecture.** The main app still stores a JavaScript-readable bearer token for client and server-rendered requests. An XSS vulnerability would expose it. An HTTP-only session design needs coordinated changes to frontend authentication, the admin panel, and Socket.IO, with CSRF controls for cookie-authenticated mutations. The API currently checks bearer tokens instead of authenticating mutations from browser cookies.
- **Socket lifecycle.** Handshakes authenticate and the application disconnects sockets for several account and membership changes. The reviewed handshake still accepts a legacy query-string token and verifies JWT expiry at connection time. End-to-end token expiry, rolling deployments, and multi-instance revocation need dedicated verification.
- **Further unbounded reads.** Dashboard calendar, project and board directories, sprint lists, channel information, and report history can still read large datasets. Full-list file and document UIs request all pages to preserve existing client-side search. Document pages still contain full document bodies, and documents edited between requests can move before the cursor. Server-side search and metadata-only document lists would address the remaining client and network cost.
- **Remaining query work.** Document details now fetch author and content once. Writes and deletes fetch ownership metadata. Boards, project members, sprint tasks, and meeting attendees include in-memory grouping or larger joins that deserve plan measurements on realistic data. Report time logs join both task and project paths. Measure candidate indexes on notifications by user and creation time, meetings by workspace and start time, and task activity by task and creation time. Evaluate tenant and sort indexes against workload before adding more write overhead.
- **Attachment and external URL handling.** Review storage bucket isolation, upload malware scanning, object lifetime, remote image locations, and MIME/content-disposition behavior in the deployment environment. The local development store and isolated permission tests do not reproduce cloud object storage.
- **Deployment verification.** Review historic data-transform migrations against a sanitized staging copy, run deployment-specific browser and long-duration resource tests, and size connection pools across replicas. Production CORS requires explicit frontend and admin origins.

## Phase 8 operator session isolation

The operator console rejects old session responses, clears session-owned dialogs and suppresses old mutation feedback. The local browser regression holds successful responses through a confirmed logout and checks database persistence and old-credential rejection. Work remains on resource-level socket audiences, account controls, and Dashboard acceptance. [Phase 8 checkpoint](docs/audit/PROGRESS.md) · [Security audit](docs/audit/SECURITY_AUDIT.md)

## Phase 9 resource authorization and first local page acceptance

Task and board socket delivery checks resource visibility on the receiving replica. The two-replica regression covers authorized delivery, unauthorized exclusion, reassignment, access-loss invalidation, deletion and a public board changing to private. A broadcast to 40 sockets sharing a session took one authorization read plus the PostgreSQL publication query. The distributed snapshot and in-flight delivery limitation remains documented. [Security audit](docs/audit/SECURITY_AUDIT.md)

Email verification is the first locally accepted page. Both of its links and its verification workflow passed the focused Chromium and Firefox checks. The corrected scoped account ledger has 64 controls, of which two meet local acceptance. The remaining 28 pages and the Dashboard remain locally incomplete. [Page acceptance](docs/audit/PAGE_VERIFICATION_REPORT.md)

## Phase 10 recovery and reset acceptance

Password recovery and reset met local acceptance. The ledger now tracks three locally accepted pages and 17 of 64 scoped authentication controls fully verified. A test-mode configuration change keeps the upload fixture on local storage. Scoped socket regressions now cover task unassignment and a resource mutation after confirmed logout in each partition direction. External release gates remain open. [Phase 10 progress](docs/audit/PROGRESS.md)

## Phase 11 local account completion

Workspace login, registration and invitation entry met local acceptance in Chromium and Firefox. The ledger now records six locally accepted pages and 42 of 64 scoped account controls fully verified. The remaining workspace authentication page is account settings. External release gates remain open. [Page ledger](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md) · [Verification](docs/audit/TEST_COVERAGE_REPORT.md)

### Phase 12 account settings checkpoint

Account settings met local acceptance after 34 focused checks passed in each browser. The ledger now records seven locally accepted pages and 56 of 64 scoped account controls fully verified. The shared account notices still require local verification before workspace authentication module acceptance. Full release acceptance remains open. [Page ledger](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md) · [Verification](docs/audit/TEST_COVERAGE_REPORT.md)

### Phase 13 workspace authentication closure

Workspace authentication and account lifecycle met local acceptance after seven focused checks passed in each browser for shared notices and the profile menu. The ledger records seven locally accepted pages, one locally accepted module and 58 of 64 scoped account controls. Dashboard acceptance and release gates remain open. [Page ledger](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md)

### Dashboard dated roadmap completion

The final dated-roadmap browser run passed 57/57 in Chromium and 57/57 in Firefox. Dated cards render their persisted Gantt bars on the initial and continued pages; undated cards remain without bars. The PostgreSQL regression verifies exact creation/deadline timestamps, null deadlines, cursor pagination and authorization. The Dashboard is locally accepted; the working ledger is 8/29 pages and 2 locally accepted modules (workspace authentication/account lifecycle and Dashboard). WebKit, formal accessibility sign-off, staging/provider checks and deployment verification remain open. [Page verification](docs/audit/PAGE_VERIFICATION_REPORT.md) · [Progress](docs/audit/PROGRESS.md)

### Phase 25 current completion checkpoint

`/sprints` is locally accepted after 31/31 focused Chromium checks against fresh disposable PostgreSQL. The route journey found and fixed a nonfunctional “Move to Backlog” action: sprint ID `0` could not pass the positive-ID route parser. A guarded explicit backlog-assignment endpoint now persists the move and is covered by PostgreSQL and browser regressions. The latest ledger at that checkpoint was **16/29 pages locally accepted, 13 locally incomplete, 0 fully release-verified**; all four Projects/tasks/boards pages were locally accepted. The API inventory contained 152 handlers. Firefox/WebKit, broad accessibility sign-off, staging/provider and deployment verification remain release blockers. The next local route was `/calendar`. See [Phase 25 progress](docs/audit/PROGRESS.md), [page ledger](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md) and [page verification](docs/audit/PAGE_VERIFICATION_REPORT.md).

### Phase 26 current completion checkpoint

`/calendar` is locally accepted after 32/32 focused Chromium checks against fresh disposable PostgreSQL. The route tests verified date-scoped meeting/deadline behavior, role visibility, meeting CRUD persistence and failure recovery, keyboard focus flows, axe scans and nine responsive widths. Fixed races between month/workspace reads, silent task-feed errors, duplicate submissions, modal focus handling and confirmed contrast/target-size defects. Latest ledger: **17/29 pages locally accepted, 12 locally incomplete, 0 fully release-verified**; Projects/tasks/boards is 4/4 locally accepted and Calendar is 1/1. The next incomplete route is `/chat`. Firefox/WebKit, broad accessibility sign-off, staging/provider and deployment verification remain open. See [Phase 26 progress](docs/audit/PROGRESS.md), [page ledger](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md) and [page verification](docs/audit/PAGE_VERIFICATION_REPORT.md).

### Phase 27 current completion checkpoint

The `/chat` route remains locally incomplete. Fixed workspace-switch stale sidebar data and responses, scoped unread counts, missing channel-list retry feedback, missing reaction rendering, channel-dialog workspace scoping, Enter-key validation, unannounced invitation-email errors and missing auth headers on invitation deep-link actions. The expanded isolated Chromium/PostgreSQL run passed **38/38 checks**, including workspace-scoped DM candidates, persisted DM sending and nonparticipant denial, sidebar invitation decline with persisted removal and access denial, channel detail cancel/save persistence, message create/react/edit/delete, author-only edit enforcement, stale workspace response suppression, retry behavior, channel dialog validation/member selection/theme, provider-failure retention/retry persistence, authenticated invitation deep-link acceptance with persisted membership, and axe WCAG 2.2 A/AA scans. Targeted ChatView/ChatSidebar/ChatInfoPanel/ChatFeed/CreateChannelModal ESLint, frontend TypeScript, frontend production build, QA syntax and diff checks passed. Overall local route count remains **17/29 accepted, 12 incomplete, 0 fully release-verified**. Next task: finish `/chat`'s remaining stale/failure invitation handling and channel member management, search/thread, wallpaper, media, authorization, keyboard and cross-module controls; then accept the page individually. Firefox/WebKit, full release accessibility, staging/provider and deployment gates remain open. See [Phase 27 progress](docs/audit/PROGRESS.md), [page matrix](docs/audit/PAGE_FUNCTIONALITY_MATRIX.md) and [page verification](docs/audit/PAGE_VERIFICATION_REPORT.md).
