# Test coverage report

## Phase 24 route evidence — Boards

- Fresh isolated PostgreSQL + Chromium: `QA_UI_GROUP=boards-page` **30/30 passed**. Includes URL-backed board selection, keyboard filtering/task opening across views, persisted column/task mutations and private board settings, restricted-role denials, failure/retry and nine responsive widths.
- Automated axe scans for WCAG 2.2 A/AA passed on Board, List, Timeline, Gantt and Create Board dialog after correcting contrast and narrow-screen view control overflow.
- Targeted frontend ESLint, frontend TypeScript, Webpack production build, QA syntax and `git diff --check` passed. Firefox was not rerun; its known local Playwright runtime incompatibility remains open.

| Layer | Evidence |
| --- | --- |
| Unit | Final run passed 13 tests in 9 suites. Unit-only Istanbul coverage was 9.78% statements, 5.53% branches, 3.1% functions and 9.23% lines. It excludes integration and browser coverage. |
| Integration | Final run passed 65 tests in 3 suites with Jest open-handle detection. New tests cover socket lifetime and origin, concurrent invitation and verification-token consumption, and authenticated SMTP. |
| API and Chrome | Final web build batch passed 398 assertions, including 198 API and 200 Chrome assertions. The first build batch used a fresh disposable database. After the SMTP-only dependency change, the backend passed a separate 198-check API run and the full integration suite. |
| Static checks | Frontend and operator lint and TypeScript passed after upgrading to Next 16.5.0. All three applications built. Backend ESLint reported 553 errors and 117 warnings on the captured run before the last SMTP fixture change. The backend lint gate remains open. |
| Tooling | Real Chrome was used. Firefox, WebKit, full accessibility/contrast review and all seven viewport widths were not run. |

Sources: [unit scripts](../../backend/package.json), [integration specs](../../backend/test), [API and browser harness](../../qa/README.md) and [page-level evidence](PAGE_VERIFICATION_REPORT.md). Source mapping and existing coverage should guide expansion of tests in invitation races, browser permissions, operator writes, provider failures and scale scenarios.


## Phase 2 results

| Check | Result |
| --- | --- |
| Backend unit tests | 13 passed |
| PostgreSQL integration with open-handle detection | 66 passed. Added the task propagation, permission-scoped totals and concurrent completion scenario. |
| API and Chromium QA | 401 passed. Three new assertions exercise remote task create, edit and delete in an open project List. |
| Production builds | Backend, frontend and operator console built under the isolated QA harness. Backend rebuilt after source lint cleanup. |
| Backend lint | Reproduced 553 errors and 117 warnings before changes. Final application source has zero diagnostics. The full backend command still fails with 183 errors and 3 warnings across the two integration specs. |
| Frontend and operator lint and TypeScript | Passed. |
| Historical upgrade and recovery | Fixture at migration 0003 upgraded and restored. Restored API health passed. |
| Browser availability | Chrome exercised. System Firefox exited during the Playwright launch probe. No installed compatible WebKit executable. |
| Accessibility | No complete automated WCAG or manual keyboard audit was performed. Existing Chrome layout and interaction assertion scope is unchanged. |

## Phase 3 results

| Check | Result |
| --- | --- |
| Backend static checks | `npm run lint` passed with zero diagnostics. `./node_modules/.bin/tsc --noEmit --incremental false` passed. |
| Backend production build | `npm run build` passed. |
| Backend unit | `npm test -- --runInBand` passed 13 tests in 9 suites. |
| PostgreSQL integration | `npm run test:e2e -- --runInBand --detectOpenHandles` passed 68 tests in 3 suites in an isolated environment. Added two-instance revocation and Dashboard workload and deadline visibility regressions in the launch-readiness suite. |
| Legacy migration and recovery | `qa/verify-legacy-recovery.mjs` passed the populated 0003 upgrade through 0009, dump/restore, migration ledger validation and restored API health. |
| HTTP performance | Both 10,000-task benchmark runs passed all four endpoint checks. See the [performance report](PERFORMANCE_REPORT.md). |
| API and Chromium | `node qa/run.mjs` passed 401 checks against a fresh disposable database and existing frontend/operator production builds. The final Chromium account rerun passed all 23 focused checks. |
| Firefox | `QA_BROWSER=firefox QA_UI_GROUP=account node qa/run.mjs --only=ui` passed 23 checks with the Playwright-pinned Firefox 141 executable. The invitation assertion now waits for the resolved invitation to lock the field. |
| WebKit | The pinned Ubuntu fallback downloaded but MiniBrowser could not load `libicudata.so.66` on the CachyOS host. A matching Docker image was absent. Run in a supported Playwright environment. |
| Frontend and operator static checks | Both `npm run lint` and TypeScript passed. Phase 3 reused the prior verified frontend and operator production builds. |

## Phase 4 results

| Check | Result |
| --- | --- |
| Static checks | ESLint and TypeScript passed for backend, browser app and operator console. |
| Production builds | All three passed through `qa/run.mjs --build` with isolated QA URLs. |
| Backend unit and integration | 13 unit tests and 70 PostgreSQL integration tests passed. Added roadmap scope and live cursor coverage, and a second-instance listener failure and recovery test. |
| API and Chromium | 407 checks passed in the full QA harness. Six new checks cover initial totals, keyboard pagination, failure/retry, full-set search, focus restoration and a two-session task move. |
| Firefox | The account group passed 23 checks on the Playwright-pinned Firefox build. The first roadmap run exposed a cross-origin fault-fixture issue. The corrected fixture intercepts the GET and sends the expected origin header. All six roadmap checks then passed in Firefox and Chromium. |
| Migration and recovery | The legacy 0003 fixture upgraded through 0009, dumped and restored, and the restored API became healthy. Phase 4 added no migration. |
| WebKit and accessibility | WebKit remains unsupported on the current host because its fallback binary requires ICU 66. Keyboard load and Escape flow were verified for the roadmap. Full accessibility and per-control acceptance remain open. |

## Phase 5 results

| Area | Evidence |
| --- | --- |
| Static and build | Backend, frontend and admin lint, TypeScript and production builds passed. |
| PostgreSQL lifecycle | 74 integration tests passed. New regressions cover two-replica concurrent refresh and logout, a replica restart, a session removed without a notification, a stalled reconciliation query, and a date-scoped agenda with tenant checks and identical deadlines. |
| Unit tests | 13 passed. Updated the two test modules to register the new database and throttler dependencies. |
| API and Chromium | 414 checks passed. Logout outage/retry and separate-session behavior, calendar keyboard selection, Today and cross-session rescheduling passed. |
| Firefox | 26 account and 4 calendar checks passed, using the pinned Firefox build. |
| Migrations | Populated 0003 through 0010, dump, restore and API startup passed. |
| Release scope | 29 pages remain partial. Silent packet partition and coordinated rollout rehearsal, full keyboard and screen-reader coverage, WebKit and staging remain open. |

## Phase 6 results

| Check | Evidence |
| --- | --- |
| PostgreSQL | 79 integration tests passed with open-handle detection. The directional tests cover a restart during a fault. A real localhost SMTP greeting timeout and suspended-account reset rejection passed. |
| Build and lint | All three production builds, lint and TypeScript checks passed. All 13 unit tests passed. |
| Chromium and API | The full harness passed 424 checks, including eight added password recovery/reset assertions and two operator sign-out assertions. The final API-only run passed 200 checks, including malformed recovery input and per-IP recovery throttling. |
| Firefox | The final account group passed 53 checks in Firefox and Chromium. Keyboard activation avoids native validation popup interference observed in the initial Firefox run. |
| Cutover | Verified old runtime and socket drainage, pre-cutover backup restoration, PostgreSQL division-by-zero migration rollback, readiness denied before 0010, new two-replica auth, legacy bearer denial and restored startup. |
| External gates | Staging ingress, provider delivery and WebKit remain unverified. Full accessibility and per-control checks remain incomplete. |

## Phase 7 verification checkpoint

- The three application lint and TypeScript checks passed. The production builds passed in the isolated `qa/run.mjs --build` verification run.
- Backend unit Jest passed 13 tests. PostgreSQL integration Jest passed 82 tests across three suites. Directional partition probes, missed notifications, role changes and 40-socket fan-out are in `backend/test/launch-readiness.e2e-spec.ts`.
- The combined API and Chromium run passed 444 checks. `qa/ui-suite.mjs` covers active expiry, operator history and same-session tabs.
- `qa/verify-legacy-recovery.mjs` passed the populated 0003 upgrade through 0011, pre-0010 readiness denial, dump and restore, migration ledger and restored API health.
- The focused Firefox account run passed 60 of 60 checks, including both active expiry cases, operator Back and Forward, and same-session tab clearing. Only scoped browser journeys were exercised.

### Phase 8 operator regression

The focused `QA_UI_GROUP=operator` journey exercises the console against fresh PostgreSQL fixtures. The suite includes held search, committed update and login responses, a tab with its requests blocked, and operator session replacement. The committed update remains visible through an independent authenticated API read, and the revoked credential receives 401 on its next write and refresh. The console drops the old result and mutation feedback. Admin lint and TypeScript passed and the admin production build completed using Webpack. The Phase 7 unit, integration and full suite measurements remain historical for this operator checkpoint.

Both final operator runs passed 26 of 26 checks. The test runner shut down its disposable PostgreSQL cluster after the verification.

### Phase 9 scoped delivery and email verification

- The targeted PostgreSQL run passed five tests across the resource matrix, 40-socket broadcast and the three blackhole directions. The measured resource broadcast used one authorization read and one publication query. In the initial full run, the measured fixture delivered to 40 sockets in 73 ms with 65,671 µs process CPU and about 27.8 MB process heap delta. These are whole-process observations during one fixture.
- The verification group passed 10 of 10 checks in each of Chromium and Firefox. It covers focus indication, minimum 4.5:1 contrast at both gradient endpoints, 320 px layout, interrupted and stalled requests, replay, both navigation controls, and persisted success and expiration outcomes. The backend covers concurrent link consumption.

The final full PostgreSQL suite passed 83 of 83 tests from a clean environment outside the app directory. The earlier single upload-fixture failure did not recur. The resource broadcast measured 61 ms, one authorization read, 56,096 µs process CPU and a 5.3 MB decrease in observed heap across the same 40-socket fixture. All 13 backend unit tests passed.

The focused board access group passed 2 of 2 checks in both Chromium and Firefox. A restricted viewer watched a public board disappear without reloading after its owner made it private. The fixture also checks that the owner still gets HTTP 200 and the former viewer receives 404.

### Phase 10 recovery and reset

- The reset page passed eight focused checks per engine in Chromium and Firefox. They cover reflow, visible input focus, empty input, multibyte validation, announced loading, interruption, success focus, automatic redirect, persisted password and revoked session. Existing browser and PostgreSQL tests cover link controls, replay, expiry and concurrent consumption.
- Six targeted PostgreSQL tests passed for account enumeration, SMTP acceptance and timeout, meeting uploads and scoped socket delivery. After disabling env-file reads in test mode, the meeting upload passed from the backend directory. The upload test now asserts the local route explicitly.
- Five expanded resource tests passed, including task unassignment and restoration, three partition directions with post-revocation task publication, and the 40-socket fixture. The latter used one authorization read and took 132 ms in this run.

The final recovery fixture passed 15 of 15 checks in Chromium and Firefox. A standalone Firefox fixture reproduced the native validity discrepancy for padded email input. The final application normalizes the email and explicitly invokes native validation, so empty and malformed addresses still send no POST. Both engines verified actual normalized submission, timeout, retries, 429 feedback, identity-neutral responses, resend state, accessible progress and focus, and narrow layout.

Login passed six focused checks per engine for labels, password visibility, narrow reflow, keyboard remember-me, duplicate submission, network failure and session-only navigation and persistence. Frontend and backend lint, TypeScript and production builds passed. Backend unit tests passed 13 of 13. The 83-test full integration result is from Phase 9. Phase 10 used focused PostgreSQL checks.

### Phase 11 login, registration and invitation

- Workspace login passed 15 focused checks in both Chromium and Firefox, including true request timeout, held and interrupted invitation acceptance, session-only and persisted credentials, and protected navigation. The original Chromium failure was a redirect synchronization issue in the test and cleared after the locator waited for the guarded destination.
- Registration passed 13 checks in each browser. The fixtures covered validation, interruption, duplicate addresses, invited membership, ordinary registration and verification message delivery to the local test mailbox. Three focused PostgreSQL tests covered redacted provider rejection during registration, concurrent link verification and scoped socket delivery. Backend lint, TypeScript and build passed.
- Final invitation confirmation passed 15 of 15 checks in each browser, including wrong-account rejection, acceptance and decline, expiry and cancellation, network retry, persisted membership and 4.5:1 text contrast. The earlier Firefox locator matched both the invitation error and the framework route announcer. The final locator checks the invitation message specifically.

### Phase 12 account settings

`QA_UI_GROUP=settings-controls` passed 30 of 30 checks in Chromium and 30 of 30 in Firefox before the profile and resend interruption cases were added. The group checks the held password response against an upstream 401 in both tabs, verifies the replacement credential after reload, uses the confirmation link captured by local mail, distinguishes blocked and successful deletes, and verifies profile, avatar and preference persistence against the disposable API and database.

The expanded checkpoint passed 34 of 34 in each browser. It also verifies interrupted profile and preference saves preserve edits, an interrupted resend can be retried, and the server's real resend limit is announced. Frontend ESLint, TypeScript in the Webpack production build, and the build passed.

### Phase 13 shared account controls and Dashboard

- `QA_UI_GROUP=account-notices` passed seven of seven in both browsers. The verification reminder stays dismissed only for the account that dismissed it. Both browsers exercised profile menu keyboard focus, both settings destinations, logout, and interrupted and persisted shared invitation actions.
- `QA_UI_GROUP=dashboard-controls` passed 21 of 21 in Chromium and Firefox. The suite checks authorized totals on the four roadmap views, keyboard continuation after a failed request, title search, live task changes, dense calendar continuation and two-session reassignment. Initial fixture failures came from counting other widgets' titles, programmatic link focus in Firefox and an incorrect assumption that an owner's personal roadmap included everyone else's assignments. The follow-up workspace switch and Reports checks are tracked in progress.
- Both engines then passed 55 of 55 for the expanded Dashboard group with pointer and keyboard search retry, independent paging, real calendar and workspace response races, cross-module completion and deletion, preview scope and same-tab outage recovery. The focused outage group separately passed 10 of 10 per engine.
- The PostgreSQL test `pages roadmap columns across mutations using scoped ID cursors` passed with the added timestamp and null-deadline assertions after all migrations ran in a disposable database. Targeted backend ESLint and TypeScript passed. The paged timestamp contract is covered separately from the legacy response.
- The final dated-roadmap browser checkpoint passed 57/57 in Chromium and 57/57 in Firefox. Both engines verified persisted due-date bars on the initial and continued Gantt pages and no bar for a task without a due date. This adds coverage without changing the bounded roadmap response or authorization scope.
### Phase 14 — Workspace overview route

`QA_UI_GROUP=workspaces-overview` passed 57/57 in Chromium against a fresh disposable PostgreSQL database. The checks verify persisted channel and board creation, quick-reply Enter and Send, persisted channel invitation, explicit member permissions, workspace switching while a destination response is held, accessible navigation/dialog focus, retry behavior, and no horizontal clipping across nine viewport widths. Frontend lint and production build passed. The final production build completed its TypeScript stage successfully. Firefox's pinned Playwright executable was unavailable; the host Firefox executable exited because it does not implement the Playwright Juggler protocol. The latest expanded route checks therefore have no new Firefox result.

### Phase 15 — Workspace settings

The initial `QA_UI_GROUP=workspace-settings` checkpoint passed 24/24 Chromium assertions. The final expanded group passed 51/51 against fresh disposable PostgreSQL. Added checks cover role/member filters, built-in roles, permission matrix controls, canceled role and member-title drafts, invite validation/copy/cancel/provider retry, team dialog keyboard behavior and cancel, load/save recovery, leave/delete confirmations, and nine viewport widths. Held-response checks continue to verify old-workspace role and team results stay hidden. Targeted ESLint, TypeScript and production build passed. No current Firefox result is claimed for this page.

### Phase 18 — Teams directory route

`QA_UI_GROUP=teams-directory` passed 27/27 Chromium checks against fresh disposable PostgreSQL. It verifies the member directory's load retry, department and status filters, search, profile and messaging controls, role/title/status mutation persistence, invite cancel and provider failure/retry, invite persistence and clipboard URL, removal cancel/confirm, restricted-member UI/API denial, stale response isolation on workspace switch, and nine viewport widths. The route exposed a real focus restoration bug: closing the profile modal returned focus to a menu item that had already unmounted. The shared page modal now returns focus to the member action trigger. Targeted ESLint, frontend TypeScript and production build passed. Firefox was unavailable in the current Playwright environment; no new Firefox result is claimed.

### Phase 19 — Projects directory route

`QA_UI_GROUP=projects-directory` passed 22/22 Chromium checks with fresh disposable PostgreSQL. Coverage includes an explicit project-load error and retry, name/description search, empty results, grid/list controls, keyboard activation of grid project links, creation validation/cancel/focus, injected provider failure and retry, exactly-once project persistence with selected team, role-based create denial in both UI and API, workspace-level list isolation, delayed prior-workspace response suppression, and nine viewport widths. Source review fixes were included in the run: project/team reads are abortable and workspace-scoped, project cards use semantic links, controls have accessible names, and the create dialog has associated labels and keyboard focus management. Targeted frontend ESLint, TypeScript and Webpack production build passed. Firefox was unavailable; no Firefox result is claimed.

### Phase 20 — Project detail route

### Phase 21 — Project detail accessibility and keyboard acceptance

The final project-detail QA passed **82/82 Chromium checks** against fresh disposable PostgreSQL and the rebuilt production frontend. The result includes persisted membership/settings, Board task mutations, List filters/sorting/keyboard controls, Calendar selection/rescheduling/keyboard month navigation, Timeline plotting, Reports totals and keyboard CSV export, upload failure/retry, file open/download/delete, role denial and project deletion dependencies. Automated WCAG 2.2 A/AA scans passed for Board, Settings, List, Calendar, Timeline, Reports and Files. Keyboard checks cover view navigation, dialog containment/restoration, task actions, calendar controls, CSV export and file opening. A prior run exposed a Timeline test race; the assertion now waits for the rendered bar after the task response and passed in the final run. Targeted lint, TypeScript, production build, QA syntax and diff checks passed. Firefox/WebKit and broader release accessibility assessment remain open.

Earlier Phase 20 checkpoint: project-detail QA passed 75/75 Chromium checks. Phase 21 extends this to 82/82 and adds automated accessibility scans and keyboard coverage; see the Phase 21 results above.

### Phase 25 — Sprints route

`QA_UI_GROUP=sprints-page` passed **31/31 Chromium checks** against a fresh isolated PostgreSQL database. The route suite verifies the explicit backlog-assignment endpoint, persisted sprint/backlog moves, cross-session status updates, role restrictions, sprint lifecycle validation and persistence, duplicate prevention, provider/load retry, axe WCAG 2.2 A/AA scans for the board/backlog/lifecycle dialogs, and nine responsive widths. The focused backend E2E test passed (1 passed, 30 skipped) for assigning a task into a sprint, returning it to backlog, persisted backlog state and rejection of a foreign-tenant task. Targeted frontend and backend lint/TypeScript, both production builds, QA syntax and diff checks passed. Firefox was not run for this route.

### Phase 26 — Calendar route

`QA_UI_GROUP=calendar-page` passed **32/32 Chromium checks** against fresh disposable PostgreSQL. It verifies calendar navigation and Today, event search/type filters, date-prefilled scheduling, database-backed task deadlines, organizer/invitee visibility, role-restricted task and meeting visibility, meeting details, create/edit/delete/cancel outcomes, invalid time refusal, attendee persistence, duplicate create suppression, 503 retry, stale page request protection, keyboard focus containment/restoration, no uncaught browser errors and nine viewport widths. Axe WCAG 2.2 A/AA scans passed on the calendar grid and both dialogs. Targeted frontend lint and TypeScript plus the production build passed; no backend code changed in this batch. Firefox was not run for this route.

### Phase 28 — Chat member and thread workflows

`QA_UI_GROUP=chat-page` passed **133/133 Chromium checks** against fresh disposable PostgreSQL and the rebuilt production frontend. It verifies stale workspace response suppression, channel-list failure/retry, persisted message creation/reaction/edit/delete, author-only edit authorization, same-user and cross-user thread parent linkage/persistence/reload, workspace-scoped DM candidate results, DM selection/send/persistence and denial to an unrelated user, private-channel invitation decline with persisted removal and denial, channel detail cancel/save persistence, channel invitation failure/retry, resend failure/recovery, invitation cancellation with persisted removal and denied access, member acceptance/removal, leaving a channel with access revoked only for the leaving member, manager-shared wallpaper persistence, non-manager personal wallpaper persistence across refresh, personal reset without changing shared configuration, channel-creation labels/focus and keyboard validation, keyboard channel selection/thread/details/member-search/invitation actions, theme selection, accessible invalid-email feedback, keyboard member selection, axe WCAG 2.2 A/AA scans of main, message/reaction, creation dialog, invitation, member search, member-management and wallpaper states, provider-failure draft retention/retry persistence, authenticated invitation deep-link acceptance, and list/composer/invitation/member-search/member-management/wallpaper fit at nine viewport widths from 320 to 1920 px. The attachment cross-module journey confirms file metadata is linked to a persisted chat message, an authorized member receives the message and can read metadata, removing membership denies file/history access while preserving owner access, and no browser errors occur. The unread cross-page test passed **3/3**, verifying global and channel badges before opening chat and their clearing after read. The focused call suite passed **36/36**, including keyboard ring/invitation dismissal, join/mute/unmute/leave and outsider authorization; voice notes passed **9/9**. Two contrast defects found by axe were fixed before the final rebuilt run. The leave workflow verifies persisted acceptance and opens the canonical channel route before exercising the details menu. `node --check qa/ui-suite.mjs` and `git diff --check` passed. Firefox was not run; this does not complete the chat route's full interaction inventory.

The focused `QA_UI_GROUP=chat-calls` run passed **33/33 Chromium checks** on disposable PostgreSQL. In addition to call file sharing, three-party audio/video receipt, mobile call controls, mute/camera behavior, participant leave/rejoin, socket reconnect and media recovery, host termination and device-track cleanup, it verifies call-room admission and recipient authorization: an outsider is denied admission and receives no invite payload while an active channel member does. `QA_UI_GROUP=chat-voice-notes` passed **9/9**, covering recording, microphone release, delivery, playback progress/completion and player reset. These runs reused fake browser media devices; they verify application behavior under the browser fixture, not physical device or production-network quality.


## Phase 30 Chat route acceptance — 2026-12-13

- Fresh disposable PostgreSQL: chat-page passed **147/147 Chromium checks**. Covered restricted-role private-channel hiding and socket admission, authorized private call delivery without leakage, persisted message/thread/DM and attachment outcomes, membership/invitation lifecycle, keyboard activation for key mutations, automated axe scans, retry and nine responsive widths.
- Reused related evidence: chat-calls passed 36/36, unread sidebar 3/3 and voice notes 9/9. No separate message-search control is exposed.
- Targeted component ESLint, frontend TypeScript, production build, QA syntax and diff checks passed. Firefox was not run in this batch; WebKit and release/staging gates remain open.


## Phase 31 Documents page acceptance — 2026-12-13

- Fresh isolated PostgreSQL and Chromium: documents-page passed **39/39 checks**. Covered search, creation/provider retry, keyboard create/save/edit formatting/delete, clipboard and preview, conflict and draft recovery, read-only and delete-any roles, mobile navigation, responsive layouts and automated axe scans.
- Fixed two axe-reported contrast failures in document updated-date and Saved-status text. Targeted component ESLint, frontend TypeScript, frontend production build, QA syntax and diff checks passed.
- Firefox, WebKit, broader accessibility assessment, staging/provider and deployment gates remain open.

## Phase 32 Files page acceptance — 2026-12-13

- Fresh isolated PostgreSQL, local object-storage fixture and rebuilt Chromium app: `QA_UI_GROUP=files-page` passed **35/35 checks**. It verifies actual upload bytes and persisted metadata/storage totals; filename search; all six file-type filters, all three modified-date options and all sort modes/reset; grid/list; keyboard download content; deletion cancellation and confirmed storage/metadata removal; upload/list 503 recovery; UI/API denial of upload for a read-only role; and deletion by a files:delete_any manager without upload permission.
- Populated and read-only route states passed automated axe WCAG 2.2 A/AA checks. Nine viewport widths passed, including the fixed 320 px overflow. No browser exceptions were observed.
- Targeted FilesView ESLint and frontend TypeScript checks passed. The frontend webpack production build passed. QA script syntax and `git diff --check` passed.
- Firefox was attempted but did not launch: the pinned executable `/home/aviinyou07/.cache/ms-playwright/firefox-1490/firefox/firefox` is missing. No Firefox checks ran in this batch. WebKit, formal release accessibility, staging and deployment remain open.

## Phase 33 Inbox page acceptance — 2026-12-13

- Fresh disposable PostgreSQL + Chromium: `QA_UI_GROUP=inbox-page` passed **23/23 checks**. It verifies persisted read/unread/mark-all/delete, all category tabs, task follow-up navigation, new task-notification delivery over Socket.IO, retry following a controlled 503, and suppression of a held response from the prior workspace.
- Automated axe WCAG 2.2 A/AA checks passed on the empty state; responsive reflow passed at nine widths and no uncaught browser errors occurred.
- Targeted Inbox component ESLint, frontend TypeScript, QA syntax and `git diff --check` passed. Firefox was not run because the pinned browser executable is absent, and no cross-browser pass is claimed. Existing successful frontend production build includes the Inbox component fixes; this batch changed only QA checks and documentation after that build.

## Phase 34 Meetings page acceptance — 2026-12-13

- Rebuilt frontend with Next 16.5.0 Webpack; build and integrated TypeScript passed. Fresh disposable PostgreSQL + Chromium: `QA_UI_GROUP=meetings-page` passed **21/21 checks**, including persisted scheduling/edit/delete, all three RSVP states, permission denials, clipboard invite link, live call join/leave, calendar navigation and controlled held-response workspace switching.
- The browser suite's axe WCAG 2.2 A/AA scan initially found low contrast in the live-status badge; foreground colors were corrected and the rebuilt final run passed. Nine responsive widths passed and no uncaught page errors were observed.
- Targeted MeetingsView ESLint, frontend `tsc --noEmit`, QA syntax and `git diff --check` passed. Firefox/WebKit and external release gates remain open.

## Phase 35 Meeting deep-link page — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=meetings-join-page` passed 7/7 checks for organizer/invitee admission and leave, non-invitee denial, malformed deep link recovery and controlled service failure recovery. No uncaught browser errors.
- Targeted ESLint, frontend TypeScript, production build, QA syntax and diff check passed. Firefox/WebKit and release gates remain open.

## Phase 36 Templates gallery — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=templates-page` passed 23/23 assertions. It verified template search and empty-state recovery, category filtering, preview modal keyboard/Escape/focus behavior, board application and persisted column configuration, simulated 503/retry, and restricted-role UI/API denial.
- Automated axe WCAG 2.2 A/AA scans passed for both gallery and preview dialog after correcting contrast issues. Responsive overflow checks passed at nine viewport widths, with no uncaught browser errors.
- Targeted component ESLint, frontend `tsc --noEmit`, production Webpack build, QA syntax and `git diff --check` passed. Firefox/WebKit and release gates remain open.

## Phase 37 Operator dashboard — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=admin-dashboard` passed 24/24. Assertions cover real metrics, controlled 503/retry, non-admin UI/API denial, all dashboard quick actions and sidebar routes, main-workspace handoff, and server-side logout.
- Whole-page axe WCAG 2.2 A/AA passed; responsive overflow checks passed at eight widths. No uncaught browser errors.
- Targeted admin ESLint, TypeScript and successful Next 16.5.0 Webpack production build passed. An initial QA attempt used a stale standalone admin artifact with the wrong API URL; the artifact was rebuilt with QA URLs. A Turbopack build attempt hit sandbox process/port binding restrictions; Webpack completed successfully. Firefox/WebKit and release gates remain open.

## Phase 38 Operator user directory — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=admin-users` passed **25/25**. Checks cover truthful failed-load state and retry, 55-row pagination and totals, department search and empty results, self-role/status protection, suspend/cancel/reactivate and token revocation, persisted role promotion/demotion, mutation failure/retry, alert-dialog keyboard focus/Escape/restoration, automated axe WCAG 2.2 A/AA, eight responsive widths and browser errors.
- Fixed the false-empty initial error state, toast announcements, confirmation dialog semantics/focus behavior and email contrast. Targeted admin ESLint and TypeScript, successful Next Webpack production build, QA syntax and `git diff --check` passed. A disposable database port collision was resolved by rerunning on a free port; the final assertions were unchanged. Firefox/WebKit and external release gates remain open.

## Phase 39 Operator system settings — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=admin-settings` passed **18/18**. Covered load failure/retry, persisted load, non-admin UI/API denial, invalid lower and upper limits, failed save preserving draft and persisted settings, successful retry with extension normalization/deduplication, and real upload-url policy enforcement for allowed, disallowed and oversized files.
- Axe WCAG 2.2 A/AA passed after correcting helper-text contrast. Responsive overflow checks passed at eight widths; no browser errors. Targeted admin ESLint and TypeScript, successful Next Webpack production build, QA syntax and `git diff --check` passed. Firefox/WebKit and external release gates remain open.

## Phase 40 Operator template catalog — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=admin-templates` passed **23/23**. Verified list/category recovery, non-admin denial, validation, create failure retaining the draft, one persisted successful create retry with exact columns, delete cancel/failure/commit, and API read-back.
- Added accessible dialog semantics, field labels, Escape/focus containment/restoration and named delete actions. Axe WCAG 2.2 A/AA passed on catalog and creation dialog after correcting low-contrast template metadata. Eight viewport widths and browser error checks passed. Targeted admin ESLint/TypeScript, successful Next Webpack production build, QA syntax and `git diff --check` passed. Firefox/WebKit and external release gates remain open.

## Phase 41 Operator themes and wallpapers — 2026-12-13

- Fresh disposable PostgreSQL + Chromium `QA_UI_GROUP=admin-themes` passed **33/33**. Covered both catalogs, controlled load recovery, non-admin route and API denial, gradient and safe-image validation, live previews, create failure with draft retention and retry, delete cancellation/failure/retry/commit, and persisted API read-back.
- Added labelled modal fields, dialog semantics, keyboard focus containment, Escape/restore behavior and named delete controls; corrected card/helper-text contrast. Axe WCAG 2.2 A/AA passed on both catalogs and the gradient form. Eight viewport widths and no-browser-error assertion passed. Targeted admin ESLint/TypeScript, successful Next Webpack production build, QA syntax and diff checks passed. Firefox/WebKit and external release gates remain open.
