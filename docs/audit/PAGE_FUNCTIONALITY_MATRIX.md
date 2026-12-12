# Page functionality matrix

Status is tracked at the feature level. `LOCALLY ACCEPTED — EXTERNAL GATES OPEN` means all applicable local functional, data and authorization checks in the page inventory passed; separately tracked cross-browser, formal accessibility, staging or deployment gates may still block release acceptance. A page remains partial when locally testable behavior is unverified or defective. Page entries below use the existing control inventory and identify remaining actions. See [page inventory](PAGE_INVENTORY.md), [API inventory](API_INVENTORY.md) and [feature traceability](FEATURE_TRACEABILITY_MATRIX.md) for source, data and permission details.

| Page | Control group | Access | Dependencies | Scope and behavior | Current evidence |
| --- | --- | --- | --- | --- | --- |
| admin-panel `/` | Operator sign-in and summary dashboard with status and navigation. | Platform Admin | Auth/login, auth/me and admin stats | No workspace ownership grants platform access. | TESTED sign-in denial and user search flows. Operator mutation controls REVIEWED. |
| admin-panel `/settings` | Workspace defaults and upload limits or extensions form. | Platform Admin | Admin settings | Global config affects operator-managed defaults and uploads. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| admin-panel `/templates` | Template create/edit fields, query filters and deletion. | Platform Admin | Admin templates and categories | Customer catalog merges operator templates and built-ins. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| admin-panel `/themes` | Theme and wallpaper tabs, edit modal, preview and delete confirmation. | Platform Admin | Admin themes and wallpapers | Changes affect public presentation settings. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| admin-panel `/users` | User search, role and status changes, pagination and error feedback. | Platform Admin | Admin users and platform mutations | Server-paged search and protection for essential admin access. | TESTED sign-in denial and user search flows. Operator mutation controls REVIEWED. |
| frontend `/` | Dashboard widgets, roadmap preview, calendar day selection, quick actions and retry. | Authenticated workspace member | Dashboard, profile and workspace APIs | Dashboard aggregates active workspace tasks, meetings, files and channels. | TESTED dashboard loading and workspace changes in Chrome. Task invalidation and per-widget state REVIEWED. |
| frontend `/boards` | Board picker, lists, cards, filter, Board/List/Timeline/Gantt views, board creation, column creation/deletion, task creation and shared task detail modal. | Board permissions and task visibility | Boards, tasks, workspace members and socket changes | Card mutations enforce independent task permissions. | LOCALLY ACCEPTED — `QA_UI_GROUP=boards-page` passed 30/30 Chromium checks on fresh disposable PostgreSQL. Verifies URL-backed board selection, keyboard filter and task opening in List/Timeline, all four view scans, column failure/retry/cancel/delete persistence, task creation persistence, private board/background creation and retry, restricted-role UI/API denial, list failure recovery, nine viewport widths and WCAG 2.2 A/AA scans of all views and Create Board dialog. Existing teamwork/realtime and distributed socket authorization evidence remains applicable. Firefox, broader release accessibility, WebKit, staging and deployment gates remain open. |
| frontend `/calendar` | Month and date selection, meeting search and type filters, day-specific scheduling, meeting details/create/edit/delete, and task deadlines. | Workspace membership; meeting writes require `meetings:create` or `meetings:manage`; meetings are visible to organizer, invitees and authorized managers; tasks follow task visibility. | Date-scoped meetings and dated tasks | Date-only deadlines and timestamp-based meetings use separate date rules. Calendar requests are abortable, response-validated and workspace/range-scoped; failure exposes retry. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. `QA_UI_GROUP=calendar-page` passed 32/32 Chromium checks against fresh disposable PostgreSQL. Covers date navigation, search/type filters, date-specific prefill, attendee-only visibility, task visibility, meeting CRUD/cancel/retry/duplicate suppression, invalid time validation, keyboard focus/Escape/restoration, axe scans of grid and dialogs, and nine viewport widths. Targeted ESLint, TypeScript, production build, QA syntax and diff checks passed. Firefox/WebKit and external release gates remain open. |
| frontend `/chat` | Channel, DM and invitation navigation, composer, older messages, reactions, edit/delete, attachments, audio, calls, people/files panel and templates. | Active workspace and authorized conversation | Chat, files, workspace, config and Socket.IO | Private conversations and call signalling require current access. | Existing message-history, 2 MB attachment, unread-count and WebRTC evidence remains valid. Updated Phase 27 `QA_UI_GROUP=chat-page` passed 38/38 Chromium checks on fresh disposable PostgreSQL: workspace stale-response suppression and channel-list retry; message/reaction/edit/delete persistence and author-only edit; workspace-scoped DM candidates, DM selection/send/persistence and denial of reads by a user without a shared workspace; sidebar invitation decline with persisted state removal and denied private-channel reads; channel details cancel without persistence and successful edit persistence; channel dialog labels, focus, whitespace/keyboard validation, theme selection, manual-email validation, keyboard member selection, axe scan and provider-failure draft retention/retry; authenticated invitation deep-link acceptance and persisted membership; 320 px overflow and no uncaught errors. Fixed stale channel/team/member visibility and responses, workspace unread-count leakage, missing retry feedback, unrendered persisted reactions, contrast/list semantics, channel-dialog workspace-scoped reads, missing keyboard submit validation, unannounced manual-email errors, and missing auth headers on invitation deep-link actions. Targeted ChatView/ChatSidebar/ChatInfoPanel/ChatFeed/CreateChannelModal ESLint, TypeScript, production build, QA syntax and diff checks passed. **Still locally incomplete:** stale/failure invitation handling and broader channel member-management lifecycle, message search and threads, wallpaper controls, call/audio flows, broader resource-denial cases, full keyboard coverage, responsive checks beyond 320 px, and cross-module outcomes. Firefox, WebKit and release accessibility/provider gates remain open. |
| frontend `/documents` | Title/content search, create, select, edit, preview, delete, drafts and conflict choices. | Workspace member, write or delete policy by action | Documents list, detail and mutations | Conditional saves produce conflicts instead of overwrites. | TESTED document conflict, drafts, retry and persisted content. Remaining controls REVIEWED. |
| frontend `/files` | Grid/list, search, type and time filters, sorting, upload, open and delete. | Workspace membership, files:manage for upload and owner or delete permission for deletion | Files list, signed URLs and storage | Client follows cursor pages to support existing full-list filtering. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/forgot-password` | Email form, resend and confirmation copy. | Public | Auth forgot-password | Generic recovery acknowledgement limits account enumeration. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/inbox` | Category tabs and notification detail, read/unread, mark-all, delete and links to resource features. | Authenticated member | User notifications and Socket.IO | Personal notifications may appear across workspaces. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/invite/:token` | Workspace and inviter summary, sign-in or register and accept invitation. | Public summary, invited account for acceptance | Workspace invitation summary and accept | Membership is granted only after valid acceptance. | TESTED invite summary, registration handoff, invited-address lock and invalid link in Chromium and Firefox. Acceptance and keyboard matrix remains partial. |
| frontend `/login` | Email, password, visibility toggle, remember me, link back to requested route and invitation flow. | Signed-out user | Auth login and invitation accept | Validation, sign-in error, busy state and safe redirect. | TESTED wrong password, sign-in, safe return destination and invalid sessions in Chromium and Firefox. Toggle, remember-me and keyboard matrix remains partial. |
| frontend `/meetings` | Upcoming meetings, search, schedule, RSVP, copy link, join and cancel/edit controls. | Organizer, invitee or allowed manager | Meetings, participant picker and Socket.IO | Membership alone does not expose all meetings. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/meetings/join/:id` | Direct meeting entry, loading and denied state, call controls and call attachments. | Meeting permission plus authenticated session | Meeting detail, Socket.IO and files | Call room access is validated server-side. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/projects` | Search, grid/list views, project navigation, and project creation with optional description and team assignment. | Project visibility and create capability are enforced by workspace/project policy | Projects, teams and workspace context | Project results and team choices must remain scoped to the active workspace; restricted members cannot create projects. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. `QA_UI_GROUP=projects-directory` passed 22/22 Chromium checks against fresh disposable PostgreSQL. Verifies error retry, description search, empty state, list/grid selection, keyboard card navigation, nine viewport widths, create-form validation/cancel/focus, provider failure and retry, persisted team assignment, role-based UI/API denial, tenant filtering and stale workspace-response isolation. Targeted ESLint, TypeScript and frontend production build passed. Firefox and formal release gates remain open. |
| frontend `/projects/:id` | Board, List, Timeline, Calendar, Files, Reports and Settings tabs. Member assignment, progress, project details and deletion. | Project read rights, per-action management permissions | Projects, tasks, files and workspace members | An inaccessible project renders an error. Project deletion detaches retained dependencies. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. Final fresh-PostgreSQL project-detail run passed **82/82 Chromium checks**. It covers persisted project membership/settings; Board creation/edit/status/drag-drop/assignment/properties/checklists/comments/deletion; List recovery, filters, sorting, keyboard task opening/completion and failed-update rollback; Calendar event selection, date rescheduling and keyboard month navigation; Timeline task plotting; report totals and keyboard CSV export; file upload failure/retry, metadata, keyboard open/download, download retry and deletion; restricted-role access; project deletion dependencies; and nine viewport widths. Axe scans of Board, Settings, List, Calendar, Timeline, Reports and Files reported no WCAG 2.2 A/AA violations. Keyboard checks cover dialog focus, tab navigation, task actions, calendar controls, export and file opening. The Timeline assertion waits for the rendered bar after the successful task response. Firefox/WebKit execution, broader manual assistive-technology assessment, staging and deployment gates remain open. |
| frontend `/register` | Name, email, password, confirmation, terms and invitation summary. | Signed-out user | Auth register and invite summary | Invited address is constrained by invitation. | TESTED blank name rejection, successful sign-up and verification prompt in Chromium and Firefox. Full form and keyboard matrix remains partial. |
| frontend `/reports` | Overview, team and time tabs with date range and CSV export. | reports:view | Reports dashboard | Report failures block export. Metrics have period and workspace boundaries. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. `QA_UI_GROUP=reports-page` passed 29/29 Chromium checks against fresh disposable PostgreSQL. The 11 controls comprise 3 view buttons, date picker plus 5 range choices, export and Open projects. Verified exact KPI/project values against API fixtures, team totals, empty time state/export feedback, all five ranges, keyboard navigation and CSV contents, failure/retry, reports:view denial, and nine widths. Axe scans on Overview, Team and Time Tracking passed WCAG 2.2 A/AA. Firefox/WebKit and release gates remain open. |
| frontend `/reset-password` | Password and confirmation controls, visible rules, submit and sign-in return. | Public with recovery link | Auth reset-password | Expired and used tokens are rejected. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/settings` | Profile, avatar, preferences, account settings, email and password changes and account deletion. | Authenticated account | Auth, users and system presentation configuration | Account deletion has ownership and dependency checks. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/sprints` | Sprint picker, backlog, board/list modes, start and complete dialogs, task creation, task detail, assignment and status changes. | Task read rights, sprint-management permission for sprint writes | Sprints, tasks and workspace members | State transitions are checked on the server; backlog assignment uses an explicit endpoint rather than an invalid zero ID. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. `QA_UI_GROUP=sprints-page` passed 31/31 on fresh disposable PostgreSQL. Covers persisted sprint/backlog moves, duplicate submission prevention, create retry, lifecycle validation/cancel/commit, cross-session status synchronization, restricted-role UI/API denial, load retry, axe WCAG 2.2 A/AA on board/backlog/lifecycle dialogs, and nine responsive widths. Targeted lint, TypeScript, production build, QA syntax and diff checks passed. Firefox/WebKit and release gates remain open. |
| frontend `/teams` | Member directory, search, desktop/mobile department filters, status filters, profile details, messaging, role/title/status assignment, invite and removal. | Workspace member; management actions require member-management capabilities | Workspace members, roles and invites | Pending invite and active membership are distinct. Member/role reads are scoped to the selected workspace; stale responses are discarded. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. `QA_UI_GROUP=teams-directory` passed 27/27 Chromium checks against a fresh disposable PostgreSQL database. Verifies load failure/retry, nine viewport widths, desktop/mobile department filters, search, message navigation, profile modal focus/Escape/close, role/status/title persistence and draft cancel, invitation cancel/failure/retry/persistence/copy, removal cancel/confirm, stale workspace response isolation, and restricted-member UI/API denial. Targeted ESLint, TypeScript and frontend production build passed. Firefox and formal release gates remain open. |
| frontend `/templates` | Template gallery, category/search, detail and board creation or template application. | Authenticated workspace account, creation depends on board or channel permission | Templates/categories and boards | Some channel template tabs store changes locally. | REVIEWED. Page-specific controls still need end-to-end assertions. |
| frontend `/verify-email` | Link status, error and navigation after verification. | Public with verification link | Auth verify-email | Handles verification and pending email changes. | TESTED valid and invalid links and dashboard reminder removal in Chromium and Firefox. Page remains partial. |
| frontend `/workspaces` | Workspace overview, board and channel entry points, workspace navigation, quick reply, creation and invitation dialogs. | Active workspace member, mutations gated by role | Workspaces, auth, boards and chat | Overview fetches user, board and channel data independently and scopes loaded previews to the selected workspace. | Locally accepted for the current route control inventory: final Chromium 57/57; prior Firefox route checks 24/24. Latest dialog focus and expanded checks need a compatible Playwright Firefox runner. See Phase 14 evidence below. |
| frontend `/workspaces/settings` | Roles, permissions, members, invite history, teams and general tabs. Role and member filters, transfer, delete and invite confirmations. | Workspace capabilities determine available tabs | Workspace roles, members, invites, teams and lifecycle | Workspace owners alone transfer or delete the workspace. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN. Final focused Chromium/PostgreSQL workflow passed 51/51, including persisted mutations, authorization, stale workspace-response isolation, failure recovery, lifecycle confirmation, keyboard/focus behavior and nine viewport widths. Firefox and formal accessibility/release gates remain open. |

## Open verification groups

- Direct navigation, role-by-role visibility and every form, menu, validation branch and state still need individual assertions.
- Firefox and WebKit, the full set of requested viewport widths, keyboard navigation and WCAG 2.2 AA checks are open.
- Reconnect, provider failure, recovery and multi-instance behaviors are linked in the cross-module matrix.

### Phase 4 Dashboard roadmap controls

| Control or state | Evidence | Status |
| --- | --- | --- |
| Board cards and column headers | First page displays 20 cards with To Do total 22. API integration also covers single-card, empty and exact-page columns. | TESTED |
| Load more and keyboard activation | Keyboard activation requests a continuation. A synthetic service outage preserves loaded cards. Clicking again appends the two remaining cards without duplicates. | TESTED |
| Filter and Escape | A title beyond the first page is returned by the API. Escape closes the search and restores focus to its button. | TESTED |
| Filtered remote status change | A Manager in a second browser session moves a task to Done. The original Dashboard displays it in Done after the scoped event. | TESTED |
| List, Timeline and Gantt continuation controls | All share the same pagination state and have continuation controls. Per-tab interaction, responsive and accessibility coverage remains open. | IMPLEMENTED |
| Workspace switch, reconnect and concurrent page requests | Scope changes clear previous results and abort requests. A reconnect requests a fresh bounded view. Browser fault and rapid-click scenarios remain open. | IMPLEMENTED |

### Phase 5 module acceptance

| Module | Locally exercised controls and rules | Remaining acceptance |
| --- | --- | --- |
| Authentication and account lifecycle | Registration, sign-in, email verification, password rejection and same-site redirects have browser evidence. Server logout retries after a failed request, clears local credentials after confirmation and preserves the independent session. PostgreSQL checks concurrent renewal, generation replay and logout racing renewal. | Password recovery and reset controls, operator logout UI, full keyboard and screen-reader review, and staging email. |
| Dashboard | Roadmap continuation, exact totals, filter, retry and remote task move have browser evidence. The scoped calendar keeps the selected day's events, limits retrieval to 20 at a time and preserves full access through continuation. PostgreSQL checks leap dates, UTC+14 boundary events and tenant scope. | Full agenda paging and out-of-order response browser tests, full accessibility, WebKit and remaining dashboard controls. |

### Phase 6 authentication control evidence

This count covers the recovery page, reset page and authorized operator sign-out. Each listed control was exercised in Chromium and Firefox.

| Surface | Controls discovered and exercised | Authorization and business outcomes | Remaining local functionality and release gates |
| --- | --- | --- | --- |
| Forgot password | 7. Work email, submit, resend, change email, logo and both sign-in links. | Invalid and empty values, keyboard submit, recovery from failed requests, resend invalidating the previous link and native navigation. The live API enforces five requests per IP per minute. PostgreSQL covers generic responses for unknown and suspended accounts and provider rejection. | Complete validation boundaries, full keyboard and visual accessibility, WebKit and staging mail. |
| Reset password | 8. Two inputs, both visibility controls, submit, logo, back to login and manual sign-in-now. | Missing and expired link feedback, mismatch feedback, replaced-token rejection, persisted password and durable session invalidation. PostgreSQL covers expired, missing-expiry, replaced and reused tokens and cross-replica revocation. | Complete concurrency and interruption cases, full accessibility, WebKit and staging. |
| Admin sign-out | 1. Sign out. | Failure is announced and keeps the credential for retry. Success clears the browser session and the revoked bearer receives 401. Member denial is independently exercised. | Admin browser Back and multi-tab flows, broader operator workflows and release gates. |
| **Scoped total** | **16 discovered, 16 exercised, 0 remaining in this control inventory.** | Workspace logout also verifies session restoration, denial on refresh in another tab, and browser Back to a protected history entry. | Local module closure remains open. |

There are 29 discovered pages. The latest verified ledger records **16 locally accepted and 13 locally incomplete**; `/sprints` is the latest addition. No page is fully release-verified. Firefox, WebKit, release accessibility sign-off, staging/provider checks, and deployment-artifact checks remain open.

### Phase 7 authentication acceptance backlog

The control counts below describe scoped source inventories. Exercised controls still require the outstanding scenarios before acceptance.

| Surface | Discovered controls | Exercised controls and evidence | Remaining local requirements |
| --- | ---: | --- | --- |
| Workspace login | 8 | 3 in the sign-in workflow. Email, password and submit. | Logo, password reveal, remember, recovery and registration navigation. Validate duplicate submission, expiry during edits, offline return and keyboard flow. |
| Registration | 10 | 6 in the signup workflow. Five form inputs including terms and submit. | Both reveal controls, logo and sign-in link. Validate duplicate submission and provider failure feedback in the browser. |
| Verification result | 1 | Automatic valid and invalid link outcomes exercised. | Exercise the result link and verify focus and error announcements. |
| Invitation entry | 7 | Registration handoff exercised. Invalid link and invite summary states checked. | Invalid-link navigation, invited sign-in, change account, accept, decline and cancel. Verify keyboard operation and persisted membership in-browser. |
| Recovery, reset and operator sign-out | 16 | All 16 exercised in the Phase 6 scoped Chromium and Firefox journeys. Phase 7 extends expiry, operator history and same-session tab checks. | Operator offline tab, stale in-flight response and logout racing refresh in browser. Complete failure and keyboard coverage across the broader account lifecycle. |
| Account settings and session controls | Census incomplete | Password change and session revocation verified at API level. | Complete the account and security tab control census. Verify email change, password change, account deletion and workspace account-menu actions in both browsers, including focus, confirmation, retry and persistence. |

Dashboard local functional acceptance is complete based on the focused cross-browser evidence below. Full release acceptance remains open for external WebKit, formal accessibility, staging and deployment gates.

### Phase 8 account control ledger

These are observed controls within the named surfaces. Workspace menus and invitation banners elsewhere in the app still need a complete module census. Exercised counts track interaction evidence. Local acceptance also requires the remaining behavior, keyboard and accessibility checks.

| Route or surface | Observed controls | Evidence and remaining local requirements | Status |
| --- | ---: | --- | --- |
| Workspace `/login` | 8 | Both engines verified labelled fields, keyboard reveal, session-only and persistent sign-in, timeout, rate-limit feedback, all navigation links, and held and interrupted invitations. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspace `/register` | 10 | Both engines verified labelled fields, keyboard toggles and navigation, validation, timeout-bounded invitation lookup, duplicate suppression, retry, and ordinary and invited registration. PostgreSQL verified provider rejection and account persistence. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspace `/verify-email` | 2 | Both navigation controls verified. Chromium and Firefox cover signed-in and signed-out navigation, focus, interruption, timeout, replay, expiration, reflow and announcements. Local API evidence covers single-use verification and the pending-email flow. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspace `/invite/:token` | 7 | Both browsers verified registration and sign-in handoff, accept and decline, outcome navigation, account isolation, expiry and cancellation, interruption, persistence, keyboard and contrast. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspace `/forgot-password` | 7 | All seven controls previously exercised. Verify full responsive reflow, announcement behavior and remaining validation boundaries. Staging mail delivery remains external. | LOCAL VERIFICATION REMAINS |
| Workspace `/reset-password` | 8 | All eight scoped controls previously exercised. Verify full responsive reflow and remaining keyboard, submission and focus cases. | LOCAL VERIFICATION REMAINS |
| Workspace account and security settings | 14 | Both engines verified resend and address confirmation, ownership-blocked deletion, retry, persistence, focus and keyboard. The full 24-control route ledger is below. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Verification reminder | 2 | Both engines verified resend and interruption, and isolated dismissal across account changes in the same tab. | LOCALLY VERIFIED |
| Operator guard and sign-out | 6 | Three sign-in controls, two access-denied actions and one authorized sign-out control. Verify both access-denied actions, malformed responses, full keyboard, reflow and unauthorized history restoration. | LOCAL VERIFICATION REMAINS |
| Dashboard `/` | Control census remains incomplete | The supported roadmap, summary/workload, Gantt, calendar, preview, quick-action, recovery and cross-module workflows have focused browser evidence. The page is locally accepted for the existing scoped control inventory; the full application-wide control census is not claimed complete. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspace overview `/workspaces` | Route control groups verified with 57 final Chromium assertions; repeated card/palette controls vary with authorized data. | Navigation, retry, channel/board previews, channel and board creation, invitation flow, quick reply, dismiss controls, workspace scoping, member-visible controls and responsive widths verified with persisted test outcomes. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |

### Phase 14 Workspace overview acceptance evidence

| Control/workflow | Evidence | Status |
| --- | --- | --- |
| Primary and workspace navigation | Boards, Templates, Home, Settings and Linked projects reached their intended routes; workspace accordion keyboard activation reports its state. | TESTED — Chromium |
| Overview loading and error recovery | A controlled channel API 503 is presented as an error, not empty data; Retry restores persisted channel data. | TESTED — Chromium |
| Board/channel previews and dismiss controls | Board and channel entry points work by keyboard; both banner dismiss controls and per-channel dismissal work. | TESTED — Chromium |
| Channel creation | Dialog focus, Escape and close restoration, labels, blank submission, failed request retention, retry and persisted channel verified. | TESTED — Chromium/PostgreSQL |
| Quick reply | Enter and Send both persisted messages; Cancel closes the editor and clears pending success UI. | TESTED — Chromium/PostgreSQL |
| Channel invitation | Dialog focus/close, invalid email, network failure retention, duplicate submission prevention and persisted invitation verified. | TESTED — Chromium/PostgreSQL |
| Board creation | Correct labels, initial focus, Escape/Cancel restoration, palette pressed state, empty title, failed request retention, retry and private setting persistence verified. | TESTED — Chromium/PostgreSQL |
| Permissions and workspace switching | Normal Employee controls follow the existing `boards:read_all` policy; channel creation/invitation controls are restricted. Held destination response does not expose previous workspace previews. | TESTED — Chromium/API |
| Responsive and accessibility checks | No clipped controls at 320, 375, 390, 430, 768, 1024, 1280, 1440 and 1920 px; labels, keyboard actions, dialog focus return and live status/error feedback checked. | TESTED — Chromium; formal accessibility gate remains open |
| Browser coverage | Prior route run passed 24/24 in Firefox. Expanded final run passed 57/57 in Chromium. Current Playwright-pinned Firefox binary is unavailable and system Firefox is not Juggler-compatible. | FIREFOX RERUN BLOCKED |

The nine scoped authentication surfaces contain 63 controls. Interaction evidence exists for at least 29 distinct controls across them, including 15 recovery and reset controls and four operator controls. That count excludes an automatic verification outcome, control rendering by itself and unreviewed shared menus. It does not establish local acceptance for any page.

### Phase 15 Workspace settings functional progress

`QA_UI_GROUP=workspace-settings` passed 24/24 Chromium assertions against a fresh disposable PostgreSQL database. It verifies custom role create/edit/delete and permission persistence, held old-workspace roles response, member search, role assignment, custom display label, suspend/reactivate, invitation creation and revocation, cancel/confirm member removal, team create/edit/member add/member remove/delete, held old-workspace Teams response, workspace rename, ownership transfer, restricted-member UI controls, server-side denial for role and invitation operations, cross-workspace role-read denial, and no uncaught browser errors. Held responses were released only after switching workspace, and stale role/team values remained hidden.

### Phase 16–17 permission, accessibility and page closure

Built-in roles are read-only for workspace owners: system-role fields and permission controls are disabled, edit actions hidden and mutation handlers guarded. The “View Matrix” title and help match that behavior. Role, invite and team dialogs expose accessible names, contain keyboard focus, close with Escape and restore focus. The final 51/51 Chromium run on a fresh disposable PostgreSQL database covers permission and member filters, role and member draft cancellation, invitation validation/copy/revoke/cancel/provider retry, team CRUD/cancel and dialog keyboard behavior, workspace load/save recovery, ownership transfer, member leave, workspace deletion, restricted-role denial, held workspace-switch responses and nine viewport widths. Targeted ESLint, TypeScript, production build, `node --check` and `git diff --check` passed. The page is locally accepted; Firefox, formal accessibility, staging and deployment remain external gates.

The settings page now aborts superseded roles/members/invites requests, hides workspace-specific data until the selected workspace's responses are validated, skips invitation reads without `members:invite`, validates list response shapes, and clears member filters and open editors on workspace changes. TeamsTab now sends an explicit workspace header, aborts superseded reads, validates team responses, hides old-workspace results and offers retry on failure. General, role, invitation, and member-filter fields now have associated labels. Targeted frontend lint, TypeScript, and the production build passed.

The preceding paragraph records the Phase 15 checkpoint and is superseded by the Phase 16–17 local acceptance evidence above. Firefox remains unavailable for the current settings route; formal accessibility and external release checks remain open.

### Phase 9 authentication acceptance

| Page | Total controls | Interaction evidence | Fully verified | Remaining local checks | Local acceptance | External blockers |
| --- | ---: | ---: | ---: | --- | --- | --- |
| Email verification (`/verify-email`) | 2 | 2 | 2 | None for the two controls and scoped verification workflow. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | WebKit, staging email delivery and release accessibility sign-off. |

**VERIFY-01** is the brand logo. **VERIFY-02** is the result link, which routes signed-out users to sign-in and signed-in users to the workspace. The logo was missing from the previous count because the shared logo component supplies the link. The corrected finite ledger contains 64 scoped controls. Two are fully verified and 62 still lack full local acceptance evidence. Other account pages retain their requirements in the table above. The page ledger remains at 29 pages with one locally accepted, one blocked only by external verification and zero fully release-verified. No module is locally complete.

### Phase 10 authentication acceptance

| Page | Total controls | Fully verified | Remaining local requirements | Known defects | Local acceptance | External blockers |
| --- | ---: | ---: | --- | --- | --- | --- |
| Password recovery | 7 | 7 | None for the scoped workflow. | Fixed cross-browser normalization, missing progress announcements, changing email during a pending resend, and missing focus restoration. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | WebKit, staging email delivery and release accessibility sign-off. |
| Password reset | 8 | 8 | None for the scoped workflow. | Fixed acceptance of values that exceed the server byte limit, duplicate submission feedback and form state left behind when the reset link changes. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | WebKit, staging email delivery and release accessibility sign-off. |

The reset controls are the logo, two password fields, two visibility buttons, submit, back to sign in, and sign in now. Phase 10 adds the `QA_UI_GROUP=reset` workflow to the existing browser and PostgreSQL evidence. Both engines passed the eight focused checks.

### Phase 10 module ledger

Shared operator authentication is tracked under Administration. Account settings and invitation entry are counted under workspace authentication.

| Module | Pages | Locally accepted | Remaining local pages | Module acceptance |
| --- | ---: | ---: | ---: | --- |
| Workspace authentication and account lifecycle | 7 | 7 | 0 | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Administration | 5 | 0 | 5 | In progress |
| Dashboard | 1 | 1 | 0 | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Workspaces and memberships | 3 | 0 | 3 | In progress |
| Projects, tasks and boards | 4 | 3 | 1 | In progress |
| Chat, notifications and meetings | 4 | 0 | 4 | In progress |
| Files, documents and templates | 3 | 0 | 3 | In progress |
| Reports | 1 | 1 | 0 | LOCALLY ACCEPTED — EXTERNAL GATES OPEN |
| Calendar | 1 | 0 | 1 | In progress |

The recovery controls are the logo, email field, submit, two sign-in links, resend, and change email. The focused recovery run passed 15 checks in each browser. The current total is 3 of 29 locally accepted pages, 26 locally incomplete pages, and 17 of 64 scoped authentication controls fully verified. No module or page has full release acceptance.

Workspace login adds eight locally verified controls in the latest checkpoint. The working total is 4 of 29 locally accepted pages and 25 of 64 scoped account controls. No module is locally complete.

Registration adds ten locally verified controls. The current total is 5 of 29 locally accepted pages and 35 of 64 scoped account controls. Workspace authentication still has invitation entry and account settings open.

Invitation entry adds seven locally verified controls. The current total is 6 of 29 locally accepted pages and 42 of 64 scoped account controls. Account settings is the last incomplete workspace authentication page.

### Phase 12 account settings controls

The settings route has 24 page controls. Fourteen already belong to the scoped account ledger. The other ten are profile and notification controls. The file picker belongs to the Change avatar workflow. Shared toast dismissal is outside the page count.

| Controls | Count | Local evidence and remaining checks |
| --- | ---: | --- |
| Account and Security navigation, profile email shortcut | 3 | Direct entry, correct tab on navigation and reload, and keyboard profile shortcut. |
| Email address, current password and Change email | 3 | Two engines covered invalid address, rejected password, interruption, duplicate requests, narrow layout, pending address and durable confirmation through the local mailbox. |
| Verification resend | 1 | Both engines verified pending and interrupted resend, retry, fresh message issuance and the actual server throttle. |
| Delete Account, Cancel and Confirm | 3 | Both engines covered default Cancel focus, keyboard focus wrap, focus restoration, cancellation, shared-owner conflict, interruption and durable deletion. |
| Current, new and confirm password fields and Update Password | 4 | Both engines covered keyboard and reflow, validation, interrupted retry, old credential denial, held replacement across two tabs and reload. |
| My Profile and Notifications navigation | 2 | Both engines covered keyboard activation, persisted profile data and switch values after reload. |
| Profile name and bio, Change avatar, Remove avatar and Save Changes | 5 | Both engines covered normalization, empty name, file type selection, interrupted save and retry, persisted resized avatar and removal. |
| Desktop alerts, Unread badge and Save Changes | 3 | Both engines covered keyboard toggling, interruption and retry, and persistence. |

All 24 route controls meet local acceptance. Fourteen belong to the account ledger, bringing it to 56 of 64 fully verified. Account settings is the seventh of 29 locally accepted pages. Shared account notices remain part of module acceptance. The route's external gates are WebKit, release accessibility sign-off and staging email delivery.

### Phase 13 shared workspace account controls

`QA_UI_GROUP=account-notices` passed seven checks per browser in Chromium and Firefox. The two scoped reminder controls bring the authentication ledger to 58 of 64. The remaining six scoped controls belong to operator authentication, which remains tracked under Administration. The workspace module is locally accepted after verifying the shared profile disclosure, both settings destinations and sign-out handoff, scoped reminder dismissal, verification retry, and invitation acceptance and decline with persisted membership.

### Dashboard completion

The page has a read-only personal roadmap. Editing and task details belong to the task and board pages. The owner can see wider team workload. Recurring elements such as date cells and continuation buttons are tracked by behavior.

| Controls and data | Local evidence | Remaining checks |
| --- | --- | --- |
| Board, List, Timeline and Gantt | Both engines exercised keyboard selection, totals and continuation availability. The 320 px fixture confirms that all four selectors fit. | Empty and filtered alternative views. |
| Filter, search and clear | Both engines verified search across unloaded records and Escape focus restoration. | Final run of Clear filter and focus restoration. |
| Roadmap continuation and retry | Both engines retained existing rows after a failed continuation and appended the remaining rows exactly once. | Parallel paging of two columns and rapid duplicate activation. |
| Gantt time scale, Earlier, Later and Today | Both engines verified scale selection, Earlier and Later, full column totals and read-only task text. | Final run of Today with the current scale retained. |
| Calendar days, Previous Month, Next Month, Today, continuation, retry and full calendar link | Both engines verified keyboard date selection and navigation, live rescheduling, adjacent date contrast, focused link navigation and a 20 plus 1 continuation. | Final held date response test. |
| Summary, progress, workload, activity and reports consistency | Two signed-in sessions verified personal scope and wider owner workload. Persisted reassignment, completion and deletion were checked against the API. | Visual and assistive summaries for chart data, meeting and file previews. |
| Workspace switch and protected data | The held refresh confirms the old scope is hidden and the fresh destination data appears. | Final removed-membership and complete browser runs. |
| Quick actions, preview links and Dashboard retry | The suite covers eight destinations with keyboard activation and real server-rendered outage behavior. | Final dual-browser results and recovery after a full upstream outage. |

### Current page and module ledger — Phase 25

| Page | Verification evidence | Remaining local requirements | Known defects | Local acceptance | External blockers |
| --- | --- | --- | --- | --- | --- |
| `/sprints` | 31 behavioral checks cover the inventoried sprint/backlog controls, persistence, authorization, cross-session status update, retry/error states, keyboard/dialog behavior, automated axe scans and nine viewport widths. | None identified in this local acceptance scope. Individual DOM controls are tracked in the route tests, not counted as independent controls here. | Fixed unreachable move-to-backlog path (`/sprints/0/tasks`) with explicit backlog endpoint. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Firefox, WebKit, release accessibility sign-off, staging/provider and deployment gates |
| `/calendar` | 32 behavioral checks cover date navigation, event filtering, task visibility, meeting CRUD, invitees, retries, input validation, duplicate submission, keyboard modal flow, automated axe scans and nine viewport widths. | None identified in this local acceptance scope. Individual DOM controls are tracked in the route tests, not counted as independent controls here. | Fixed out-of-order month/workspace result exposure, silent task-feed failure, inert deadline buttons, modal focus gaps, duplicate form submission and observed contrast/target-size issues. | LOCALLY ACCEPTED — EXTERNAL GATES OPEN | Firefox, WebKit, release accessibility sign-off, staging/provider and deployment gates |

Current route ledger: **17/29 locally accepted, 12 locally incomplete, 0 fully release-verified**. Current module ledger: **Projects, tasks and boards — 4 pages, 4 locally accepted, 0 remaining locally incomplete; Calendar — 1 page, 1 locally accepted, 0 remaining locally incomplete**. The next page is `/chat`; its remaining local controls and workflows have not yet been verified in this execution batch.
