# Application architecture

| Process | Entry and stack | Boundary |
| --- | --- | --- |
| Customer app | Next.js App Router, React, Tailwind. `frontend/app/layout.tsx` and route-level pages | Client fetch wrapper adds authorization and workspace context. Home also fetches profile and dashboard on the server. |
| Operator console | Separate Next.js application under `admin-panel/app` | Platform authentication through the same Nest API. Management routes require the platform Admin role. |
| Backend | NestJS and Express in `backend/src/main.ts`, `app.module.ts`, and `app.setup.ts` | DTO validation, JWT auth, workspace guard, controller, service and Drizzle queries. |
| Realtime | Socket.IO adapter, ChatGateway, NotificationsGateway and RealtimeService | The same API process hosts authenticated sockets, workspace presence, conversation rooms and user notifications. WebRTC media is negotiated over Socket.IO and traverses peer connections or TURN. |
| Relational database | PostgreSQL and Drizzle in `backend/src/database` | App-owned pool, UTC connection option, SQL migrations and the migration ledger. |
| Files and mail | StorageService and MailService | Production object storage is R2 or S3-compatible. Local signed uploads are for development. SMTP transports invitations, recovery and verification mail. |
| System configuration | SystemConfigService and AdminService | Platform settings in PostgreSQL, including public catalog and workspace defaults. |
| QA | Jest, Supertest, Socket.IO client, Playwright Core and Chrome | Dedicated `_test` database and a clean runtime environment. The QA harness runs three built apps plus an outage frontend. |

## Request and event flow

1. The browser selects a workspace. Its fetch headers carry the bearer credential and workspace ID.
2. AuthGuard verifies the JWT and resolves current account state. WorkspaceGuard resolves membership and required permission keys when a workspace is required.
3. Feature services check the requested resource, relationship or ownership before reading or mutating rows. Role and object checks are separate. Several item endpoints resolve the resource workspace directly.
4. Writes can emit user or workspace events. Socket handlers authenticate the connection and check resource access for channel and call actions. Operator actions use platform role checks.
5. On upload, the API issues a signed storage URL, the browser transfers bytes to storage, and the API registers metadata after verifying the object.

There is no independent worker or scheduler package in the discovered applications. Async email and storage work runs in the service process. React context, browser storage, in-memory presence and browser polling are present. No shared distributed cache or Socket.IO adapter was found. Deployments use Docker Compose or the documented standalone and reverse-proxy setup. No repository CI workflow was found in discovery.
