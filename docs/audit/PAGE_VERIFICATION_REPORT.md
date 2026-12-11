# Page verification report

All 29 routes were mapped. The suite used Chrome, API requests and source review. Email verification, password recovery, password reset, workspace login, registration and invitation entry meet their local acceptance requirements. Release acceptance remains open. The status column separates exercised pages from pages with source or build evidence only.

| App | Route | Status | Evidence and remaining work |
| --- | --- | --- | --- |
| admin-panel | `/` | PARTIALLY VERIFIED | Operator sign-in, Member access denial and server-side user search verified. All mutations and error variants remain incomplete. |
| admin-panel | `/settings` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. |
| admin-panel | `/templates` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. |
| admin-panel | `/themes` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. |
| admin-panel | `/users` | PARTIALLY VERIFIED | Authorized operator search and role rejection passed. Operator sign-out failure, retry, credential clearing and server revocation passed in Chromium and Firefox. User-management mutation coverage remains partial. |
| frontend | `/` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | The expanded Dashboard group passed 57/57 in Chromium and 57/57 in Firefox. It covers bounded independent roadmap paging, full totals, search/filter and retry, four roadmap views, persisted dated Gantt cards on both initial and continued pages, calendar navigation and selected-day continuation, task mutations across sessions/modules, workspace response isolation, previews, quick actions, outage recovery and keyboard interactions. WebKit, formal release accessibility sign-off, staging and deployment gates remain open. |
| frontend | `/boards` | PARTIALLY VERIFIED | Realtime create/move/delete evidence and retries. 4 device assertions. |
| frontend | `/calendar` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/chat` | PARTIALLY VERIFIED | Chat, paging, attachments and WebRTC. |
| frontend | `/documents` | PARTIALLY VERIFIED | Conflict, draft restore, responsive and retries. 4 device assertions. |
| frontend | `/files` | PARTIALLY VERIFIED | Responsive, retries and API upload/download. 4 device assertions. |
| frontend | `/forgot-password` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Seven controls covered. Browser checks verified reflow, normalization, real timeout, duplicates, retries, loading and failure announcements, focus and generic confirmation. PostgreSQL and SMTP fixtures covered provider failures and reset-token lifecycle. |
| frontend | `/inbox` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/invite/:token` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Seven controls verified. Chromium and Firefox passed sign-in and registration handoff, accept, decline, retry, wrong-account denial, expiry and cancellation, keyboard and contrast checks. |
| frontend | `/login` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Eight controls verified. Both browsers passed persistent and session-only sign-in, navigation, retry, timeout, duplicate suppression, and invitation success and fallback. |
| frontend | `/meetings` | PARTIALLY VERIFIED | Responsive, permissions and timezone scenarios. 4 device assertions. |
| frontend | `/meetings/join/:id` | PARTIALLY VERIFIED | Call and room access evidence, exact route journey incomplete. |
| frontend | `/projects` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/projects/:id` | PARTIALLY VERIFIED | Phone and tablet project detail verified. Tab CRUD and permissions remain incomplete. |
| frontend | `/register` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Ten controls verified. Chromium and Firefox passed ordinary and invited registration, linked-field validation, focus and reflow, duplicate handling, interruption and navigation. The isolated backend verified account persistence on verification delivery failure. |
| frontend | `/reports` | PARTIALLY VERIFIED | Responsive, authorization and outage recovery. 4 device assertions. |
| frontend | `/reset-password` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Eight controls covered. Prior Chromium and Firefox journeys cover both reveal controls, links, expired or missing tokens and retry. Phase 10 adds narrow reflow, focus, byte and character limits, interrupted submission, redirect and persistence. Concurrent token consumption and cross-replica revocation are covered in PostgreSQL. |
| frontend | `/settings` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | `QA_UI_GROUP=settings-controls` passed 34 checks in each of Chromium and Firefox. The 24 settings controls cover profile and avatar persistence, email change and resend, cross-tab password replacement, account deletion and notification preferences. WebKit, staging delivery and release accessibility sign-off are open. |
| frontend | `/sprints` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/teams` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/templates` | PARTIALLY VERIFIED | Production build and source review. Interactive journey and edge cases unverified. 4 device assertions. |
| frontend | `/verify-email` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Both controls passed Chromium and Firefox. Verification persisted after retry, expired and used links were announced, timeout recovered, and keyboard focus, 320 px reflow and action contrast passed. WebKit and staging email remain open. |
| frontend | `/workspaces` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Final focused Chromium route journey passed 57/57 using a fresh isolated PostgreSQL database. Covers navigation, errors/retry, channel/board creation and persistence, quick replies, invitation persistence, permissions, workspace response isolation, keyboard/focus behavior, and responsive overflow at nine viewport widths. Prior route-level Firefox run passed 24/24, but the latest expanded dialog checks could not rerun: pinned Playwright Firefox was absent and system Firefox is incompatible with Playwright Juggler. Formal accessibility, WebKit and staging gates remain open. |
| frontend | `/workspaces/settings` | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Final `QA_UI_GROUP=workspace-settings` passed 51/51 Chromium checks against fresh disposable PostgreSQL. Covers role/member filters, read-only built-in roles, role/member draft cancellation, invite validation/copy/revoke/cancel/provider retry, team CRUD/cancel and dialog keyboard behavior, workspace load/save recovery, transfer/leave/delete outcomes, authorization denials, held-response isolation, and nine viewport widths. Targeted ESLint, TypeScript and production build passed. Firefox, formal accessibility, staging and deployment remain open. |

### Phase 7 authentication verification

Chromium confirmed that active workspace access-token and durable-session expiry redirect without a reload. The operator browser journey verified retry after logout failure, clearing a second tab, Back and Forward navigation, denied use of old credentials and continued access for an independent session. No acceptance status changed. The account matrix records the remaining offline tab, waiting response, account-settings, and accessibility scenarios.

Focused Firefox passed the same active-expiry and operator history and tab assertions. Both browsers also exercised recovery and reset keyboard controls. WebKit remains blocked by ICU 66 on the local host. Full keyboard, focus, contrast and reflow acceptance remains open.

### Dashboard local acceptance checkpoint

The final dated-roadmap run passed 57/57 in Chromium and 57/57 in Firefox. Both engines verified due-date bars on the initial and continued Gantt pages, including an undated task with no bar. The focused PostgreSQL regression verified exact timestamps, null deadlines, cursor continuation and authorization. Earlier evidence in the Phase 13 checkpoint covers independent column paging, full totals, filtering, calendar behavior, task lifecycle consistency, role visibility, outage recovery, previews, keyboard operation and responsive behavior. This page is locally accepted for its inventoried functionality; full application-wide control discovery and external release gates remain distinct and open.
