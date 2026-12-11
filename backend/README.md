# nannex API

NestJS 11, Drizzle ORM (PostgreSQL) and Socket.IO. It serves the workspace app (`../frontend`) and the
operator console (`../admin-panel`). For Docker and production setups, see `../DEPLOYMENT.md`.

## Local setup

1. Create an empty PostgreSQL 16 database.
2. `cp .env.example .env`, then set `DATABASE_URL` and `JWT_SECRET` (for example `openssl rand -hex 32`).
   Everything else is optional; the comments in `.env.example` describe each setting and its fallback.
3. `npm install`
4. `npm run db:migrate` applies the SQL migrations in `drizzle/`.
5. `npm run start:dev` starts the API on http://localhost:3001 (`PORT`).

The first account registered on a fresh database becomes the platform admin and can sign in to the
operator console.

Without object storage configured, uploaded files are stored in `uploads/` (development only). Without
SMTP, emails are printed to the console instead of being sent.

## Changing the database schema

Edit `src/database/schema.ts`, run `npm run db:generate` to create a migration in `drizzle/`, review the
generated SQL, and commit it together with the schema change. The Docker image applies pending
migrations when it starts (`npm run migrate:prod` does the same for a local build).

## Tests

- `npm test` runs the unit tests.
- `npm run test:e2e` runs the multi-tenant security tests against a real database. They create users and
  workspaces, so they refuse to run unless `DATABASE_URL` points at a database whose name ends in `_test`.
  Create and migrate that database first:

  ```bash
  DATABASE_URL=postgresql://user:pass@localhost:5432/workflow_test npm run db:migrate
  DATABASE_URL=postgresql://user:pass@localhost:5432/workflow_test npm run test:e2e
  ```

## Code quality

- `npm run lint` reports problems; `npm run lint:fix` also applies automatic fixes.
- `npm run format` formats `src/` and `test/` with Prettier.
