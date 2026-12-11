# Production Deployment & Company Onboarding Guide

## 1. Overview & Architecture

The platform is an **All-in-One Multi-Tenant B2B SaaS Collaboration Platform** providing full feature parity with **Trello, Slack, Microsoft Teams, and Jira**, governed by a strict Role-Based Access Control (RBAC) engine and complete tenant data isolation.

| Service | Technology | Port | Purpose |
|---|---|---|---|
| **Database** | PostgreSQL 16 + Drizzle ORM | `5432` (internal) | Relational storage; not published outside the compose network |
| **Backend** | NestJS 11 + Socket.IO | `3001` | REST APIs, real-time presence, WebSockets, RBAC guards |
| **Customer App** | Next.js 16 (Turbopack) | `3000` | Customer-facing SaaS workspace dashboard |
| **Operator Console** | Next.js 16 (Turbopack) | `3002` | Platform developer/operator super-admin tool |

---

## 2. One-Command Docker Deployment (Recommended)

All services can be orchestrated with a single command:

```bash
# 1. Clone the repository
git clone https://github.com/nandinisharma2314/virtual-workspace.git
cd virtual-workspace

# 2. Create .env next to docker-compose.yml. Compose reads its variables from this file
#    (not from backend/.env). POSTGRES_PASSWORD and JWT_SECRET are required.
cat > .env <<ENV
POSTGRES_PASSWORD=$(openssl rand -hex 16)
JWT_SECRET=$(openssl rand -hex 32)
ENV

# 3. Build and launch all containers in detached mode
docker compose up -d --build
```

The backend container applies pending database migrations from `backend/drizzle` before it starts.

Every other setting is optional and goes in the same root `.env` (see `backend/.env.example` for what each one does):

- **Public URLs** for a real domain: `FRONTEND_URL`, `ADMIN_URL`, and `NEXT_PUBLIC_API_URL`. `NEXT_PUBLIC_API_URL` is compiled into the two web apps, so rebuild (`docker compose up -d --build`) after changing it.
- **File storage**: `R2_*` or `AWS_*`/`S3_*`. Without a bucket, uploads are disabled in production.
- **Email**: `SMTP_*`. Without it, invitations and password-reset emails are not sent.
- **Video calls**: `STUN_SERVER_URL`, `TURN_*`, `WEBRTC_FORCE_RELAY`.
- **Proxy**: `TRUST_PROXY=true` when the API runs behind a reverse proxy (section 3).

**First platform admin:** the first account registered on a fresh database becomes the platform admin, who can sign in to the operator console. Register that account yourself right after the first deployment.

Postgres is not published on the host. To inspect it locally, add a `docker-compose.override.yml` with `ports: ["127.0.0.1:5432:5432"]` under the `postgres` service.

### Before launch

Work through this list before real users sign up:

- [ ] **Email (`SMTP_*`).** Invitations, password resets and email verification are sent by email. Without SMTP nothing is sent (in production the backend only logs a warning, never the link), so nobody can join a workspace or recover an account. Send yourself a password reset to check it.
- [ ] **File storage (`R2_*` or `AWS_*`/`S3_*`).** Production uploads (files, chat attachments, voice notes, files shared in calls) are disabled without a bucket. Upload a file and download it again to check.
- [ ] **TURN server (`TURN_*`).** Only STUN is configured by default, so calls fail for people behind strict NATs or corporate firewalls. Use a TURN service (or coturn) and test a call between two different networks.
- [ ] **Reverse proxy (`TRUST_PROXY=true`).** Behind nginx or a load balancer, set this so sign-in and invitation limits see each person's address instead of the proxy's. Without it everyone shares one limit.
- [ ] **Public URLs.** `FRONTEND_URL`, `ADMIN_URL` and `NEXT_PUBLIC_API_URL` must be the real `https://` addresses; links in emails use `FRONTEND_URL`. Rebuild the web apps after changing `NEXT_PUBLIC_API_URL`.
- [ ] **First admin.** Register the platform admin account yourself before the site is public (the first account becomes admin).
- [ ] **Secrets.** Use fresh random values for `POSTGRES_PASSWORD` and `JWT_SECRET`. The database password that was once committed to this repository is public: change it anywhere it is still used. Changing `JWT_SECRET` signs everyone out.
- [ ] **Time zone.** The API stores every timestamp with its time zone and opens database sessions in UTC, so the server's zone doesn't matter; still, keep Postgres and the hosts on UTC so logs line up.
- [ ] **Upgrading an existing database.** Migration `0005_launch_readiness` converts timestamp columns to `timestamptz`, moves profile photos out of the users table and gives existing roles their new permissions. Back up first and try it on a copy (see [Upgrading a database](#upgrading-a-database)). Times written before the upgrade by a non-UTC database stay offset by that zone.
- [ ] **Backups.** Schedule `pg_dump` (or volume snapshots of `postgres_data`) and test a restore. Object storage needs its own backup or versioning.
- [ ] **Monitoring.** `GET /health` returns 200 only when the database answers; point an uptime check at it. Keep container logs (`docker compose logs`) with a retention limit, and add error tracking if you can.

### Upgrading a database

If the database was created by these migrations, `npm run migrate:prod` applies whatever is pending (the Docker image does this on every start).

A database created with `drizzle-kit push` has an empty `drizzle.__drizzle_migrations` table, so the migrator would try to create every table again and fail. Apply the pending files by hand, then record that the database is up to date. For a database at the `0003` schema:

```bash
cd backend
pg_dump "$DATABASE_URL" > backup-before-upgrade.sql

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f drizzle/0004_scoping_constraints_and_columns.sql \
  -f drizzle/0005_launch_readiness.sql

# Later migrations run normally once this row exists (the number is 0005's "when" in drizzle/meta/_journal.json).
psql "$DATABASE_URL" -c "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('baseline-through-0005', 1792677191235)"
```

The transaction means a failure changes nothing. An error that a table or column already exists means the database is ahead of `0003`, so skip the files it already has.

What people will notice:

- **Email verification.** New accounts are asked to verify their address but can use their own workspace right away. Invitations to other workspaces appear in the app only after verification, and email changes take effect only after the new address is confirmed.
- **Limits.** 10 wrong passwords lock an account for 15 minutes; each person can send 20 invitations an hour, and each workspace 100 a day.

### Stopping & Inspecting Containers
```bash
# Check service logs
docker compose logs -f backend

# Stop the stack
docker compose down
```

---

## 3. Reverse Proxy & Domain Routing (Nginx Configuration)

For production with SSL (Let's Encrypt / Certbot), route your subdomains to the respective local ports:

```nginx
# 1. Customer Workspace App (e.g. app.yourcompany.com)
server {
    server_name app.yourcompany.com;
    location / {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# 2. Backend API & WebSockets (e.g. api.yourcompany.com)
server {
    server_name api.yourcompany.com;
    location / {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# 3. Operator Console (e.g. admin.yourcompany.com)
server {
    server_name admin.yourcompany.com;
    location / {
        proxy_pass http://localhost:3002;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Bare-Metal / PM2 Production Deployment

Each app reads its settings from its own env file: `backend/.env`, `frontend/.env.local` and `admin-panel/.env.local` (copy the matching `.env.example`). The web apps compile `NEXT_PUBLIC_*` values in at build time.

```bash
# 1. Build the backend and apply database migrations
cd backend
npm install
npm run build
npm run migrate:prod   # applies pending migrations from ./drizzle

# 2. Start Backend with PM2
pm2 start dist/main.js --name "workflow-backend"

# 3. Build & Start Customer Frontend (a standalone server; copy the static assets next to it)
cd ../frontend
npm install
npm run build
cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/
PORT=3000 pm2 start .next/standalone/server.js --name "workflow-frontend"

# 4. Build & Start Operator Admin Panel
cd ../admin-panel
npm install
npm run build
cp -r .next/static .next/standalone/.next/
PORT=3002 pm2 start .next/standalone/server.js --name "workflow-admin"
```

---

## 5. Company Onboarding & Multi-Tenant Lifecycle

### Step 1: Company Owner Registration
- A new customer (e.g., Acme Corp) signs up at `https://app.yourcompany.com/register`.
- The system automatically provisions their primary company workspace (`Acme Corp`) and assigns the registrant as **Workspace Owner**.
- Default workspace roles are automatically seeded: `Admin`, `Manager`, `Supervisor`, and `Normal Employee`. Platform roles (admin console) are only `Admin` and `Member`.

### Step 2: Custom Roles & Permissions Configuration
- The Owner navigates to **Workspace Settings** (`/workspaces/settings`).
- Under **Roles & Permissions**, the Owner can define custom roles (e.g. *Frontend Contractor*, *Product Manager*, *QA Engineer*) selecting exact permissions from the permission matrix:
  - `projects:read_all` vs. `projects:read_assigned`
  - `tasks:read_all` vs. `tasks:read_assigned`
  - `boards:read_all` vs. `boards:create`
  - `sprints:manage`
  - `meetings:create` (schedule and edit your own meetings) vs. `meetings:manage` (every meeting). Meetings are visible to their organizer, the people invited and workspace admins.
  - `files:delete_any` and `documents:delete_any` (delete other people's files and documents; everyone can delete their own)

### Step 3: Inviting Teammates
- Under the **Invitations** tab, the Owner enters teammate emails and selects their role.
- Each invitation is emailed as a link (`/invite/[token]`) that works only for the invited address, also for people who already have an account. Nobody is added to a workspace until they accept.

### Step 4: Member Acceptance & Strictly Scoped Access
- The invited member opens the link, signs up or signs in with the invited address, and accepts. Signed-in members with a verified address also see pending invitations in the app.
- Owners can hand a workspace to another member (**Workspace settings → General → Transfer ownership**); members can leave a workspace from the workspace menu.
- **Leak-Proof Scoping**:
  - The UI dynamically hides unauthorized navigation items, creation actions, board columns, sprint controls, and scheduling buttons.
  - Tenant isolation is enforced by the API: every workspace request must carry `x-workspace-id` for a workspace the caller belongs to, and records from another workspace return `403`/`404`. This is covered by `backend/test/saas-rbac.e2e-spec.ts` (run it only against a database whose name ends in `_test`).

## Coordinated authentication cutover for migration 0010

This Docker Compose file runs one named backend. A separate load balancer may route to more backends. Inventory all HTTP and WebSocket upstreams, including direct access to published port 3001, before scheduling the maintenance window. Old API builds accept a signed token without checking PostgreSQL session state. A rolling mixture of old and new authentication servers is unsafe.

1. Build the candidate images with `docker compose build backend frontend admin-panel`. Rehearse the schema upgrade and restore with isolated data. Take a verified database backup and record its restore point and current migration ledger.
2. Return a maintenance response at every public ingress and block direct backend access. Stop old containers, including every replica outside this Compose project. For this project run `docker compose stop backend frontend admin-panel`. Confirm old upstreams are gone and existing WebSocket clients disconnected. Test any direct exposure separately from the proxy.
3. With PostgreSQL running, apply the migration once using `docker compose run --rm --no-deps backend node dist/database/migrate.js`. Verify the command and inspect the migration ledger. The backend container also runs the migrator at startup.
4. Keep maintenance active. Start the candidate backend with `docker compose up -d --no-deps backend`. Check `/health` from the isolated upstream network. Confirm a pre-0010 token receives 401, an existing account can sign in, and the new credential succeeds. On every upstream, verify a refresh and server-side logout. Confirm WebSocket admission succeeds with a current credential and fails after revocation.
5. Start the updated browser apps using `docker compose up -d --no-deps frontend admin-panel`. Confirm browser logout reaches the server and both apps request a new sign-in for legacy credentials. Restore traffic only when all eligible upstreams pass. Monitor HTTP 401 and 503 rates, listener reconnect warnings and socket reconnections.

Keep maintenance active if migration fails, a replica fails readiness, a legacy replica is reachable, or authentication checks fail. Before applying the schema, restarting exclusively the old release can restore the previous state. After migration, prefer forward repair or rollback to a session-aware build. Any emergency return to a legacy verifier requires coordinated invalidation of all credentials before traffic resumes. If restoring an earlier database, account for writes since the backup and invalidate restored sessions before admitting users. A backup can resurrect sessions revoked after its snapshot.

The local harness exercised a tracked pre-session runtime on a migration-0009 fixture, drained it and tested two current replicas. It verified pre-cutover backup restoration, a failed migration rolling back, and post-migration restored startup. The tracked source had a pre-existing type error in the file service and the compiler still emitted the runtime used for this authentication rehearsal. The exact migration-0009 release artifact and actual staging routing layer remain a separate gate.

### Realtime delivery upgrade with migration 0011

Apply 0011 before admitting upgraded replicas. The readiness check requires the session and realtime version tables. Drain old WebSocket-serving replicas and prevent reconnections to them before reopening ingress. Older code lacks the protected delivery check even with the new schema installed. Keep the durable session schema and authorization triggers in place during forward recovery. Verify a committed logout on one replica stops new protected payloads on another and that an independent session still receives them. The existing 0010 legacy-session and maintenance instructions continue to apply when both migrations are pending. The exact old release image and staging ingress rehearsal remain release gates.

### Resource-scoped socket rollout

Remove older API replicas from WebSocket ingress and disconnect their existing WebSocket clients before enabling protected task or board delivery under the new release. Old replicas can still emit legacy workspace-wide resource identifiers. Start the updated replicas, check health, then verify both authorized delivery and exclusion between different replicas before restoring traffic. Resource publication uses transient PostgreSQL notifications. Clients reconcile after reconnecting.
