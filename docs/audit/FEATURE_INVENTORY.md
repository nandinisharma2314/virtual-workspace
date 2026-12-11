# Feature inventory (30 capabilities)

| Feature | Entry | Outcome | Access and validation | Coverage |
| --- | --- | --- | --- | --- |
| Account registration | /register | Account and owned workspace or invitation landing | Public DTO, password policy and invited address check | QA Accounts and sessions |
| Login and refresh | /login | Token and selected workspace with lockout and generic login errors | Credential check, account state and JWT guard for refresh | QA Accounts and sessions |
| Sign-out | Common top bar | Clear browser credential and return to sign-in | Browser session ownership | QA revoked session and ordinary logout review |
| Password recovery | /forgot-password and /reset-password | Generic request response and atomic reset | DTO, throttling and single-use expiring token | QA reset and launch readiness concurrency |
| Verification and email change | /verify-email and /settings | Verified account or changed sign-in email | Email link, token and password for email change | QA verification and address changes |
| Profile, photo and preferences | /settings | Update profile preferences and safe avatar URL | Caller identity and photo validation | QA Photos |
| Account deletion | /settings | Remove account with ownership checks | Caller or operator policy and workspace ownership constraints | RBAC and QA account tests |
| Workspace lifecycle | /workspaces and /workspaces/settings | Create, select, leave, transfer or delete workspace | Member or owner as action requires | QA Ownership and leaving |
| Workspace invitations | /invite/:token and /workspaces/settings | Accept, decline, revoke, resend and expire invitations | members:invite to issue, invited email and live pending state to respond | QA Invitations |
| Roles and permissions | /workspaces/settings | Scoped role definitions and assignments | roles:manage and no grant beyond caller rights | RBAC integration |
| Member management | /teams and /workspaces/settings | Manage roles or remove access | members:assign_role or members:remove | RBAC and QA Live chat access |
| Teams | Workspace settings Teams tab | Team CRUD and membership | Active member and teams:manage for writes | RBAC integration |
| Projects | /projects and /projects/:id | Manage projects and assignments | Project read, create, assign, edit and delete permissions | RBAC and QA project screens |
| Boards and columns | /boards | Open and modify board and column layout | Board visibility and edit permission | QA Boards |
| Task lifecycle and assignment | /boards, /projects/:id and /sprints | Create, update, assign, move and delete tasks | Own or assigned tasks and task permission keys | RBAC, QA and task status unit tests |
| Task checklists, comments and history | Board card detail | Update checklist, add comments and view history | Task access and mutation rules | Route and browser source review |
| Sprints and backlog | /sprints | Plan work, start and complete sprints | Task read rules and sprints:manage | QA Sprint transitions |
| Channels and invitations | /chat | Create, invite, leave and manage channels | Workspace access, conversation acceptance and channel management | QA chat and tenant access |
| Direct messages and history | /chat | Read, send, edit, react and page older messages | Authorized channel or DM participants | QA messages and Chrome |
| Presence, typing and unread counts | /chat and shared chrome | Scoped presence and read counts | Shared workspace and conversation membership | QA Live chat |
| Calls and screen sharing | /chat and /meetings/join/:id | Negotiate media and call chat | Conversation or meeting access, host controls | Chrome call suite |
| Meetings and calendar | /meetings and /calendar | Schedule, RSVP, show deadlines and join | Organizer, invitee or manager and task visibility | QA timezones and permissions |
| Notifications | /inbox and top bar | Read, mark all, delete and receive updates | Recipient ID and workspace scope | QA unread and wrong-recipient tests |
| Files and attachments | /files, project, chat and call | Registered metadata, download and permitted deletion | Workspace upload rights or conversation access | QA file bytes and cursor integration |
| Documents and drafts | /documents | Edit, restore draft or resolve conflict | Workspace access, author or role; save version check | Chrome and concurrent save integration |
| Dashboard and workload | / | Aggregate personal work and visible context | Workspace access and tasks:read_all for wider visibility | QA timezones and Dashboard integration |
| Reports, time display and CSV | /reports | Period analytics and CSV export | reports:view | QA reports and frontend rendering |
| Templates and local boards | /templates and /chat | Template selection and applied defaults | Catalog visibility plus mutation permission | QA template route and source review |
| Operator users | Operator /users | Search, page and change user state or role | Platform Admin | QA Admin console and admin RBAC |
| Operator settings and catalog | Operator /themes, /templates and /settings | Manage defaults, categories, background and templates | Platform Admin for writes, permitted public reads | Build and source review, CRUD coverage incomplete |

Check exact endpoint paths and decorators in the [API inventory](API_INVENTORY.md). No independent organization model, recurring-task system, task dependency graph, attachment restore flow or immutable audit ledger was located. Time log rows appear in reporting. A full time-entry workflow was not verified. Template-local workflows and operator settings have incomplete behavioral coverage.
