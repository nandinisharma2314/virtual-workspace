// Builds an isolated 0003 database, upgrades it with the actual migrator,
// then restores a dump into a second isolated database and repeats integrity checks.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { createRequire } from "node:module";
import { io } from "socket.io-client";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const input = process.env.QA_RECOVERY_DATABASE_URL;
if (!input) throw new Error("QA_RECOVERY_DATABASE_URL must point at a disposable local cluster");
const maintenance = new URL(input);
if (!["postgres:", "postgresql:"].includes(maintenance.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(maintenance.hostname) ||
    maintenance.pathname !== "/postgres" || maintenance.search) {
  throw new Error("Use a loopback PostgreSQL connection to the postgres maintenance database");
}
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const migrations = path.join(repoRoot, "backend/drizzle");
const backend = path.join(repoRoot, "backend/dist");
const currentEntry = path.join(backend, "main.js");
const oldEntry = process.env.QA_LEGACY_API_ENTRY;
const cutoverSecret = randomBytes(32).toString("hex");
const fixturePassword = "Isolated-Cutover-123!";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-legacy-"));
const env = { PATH: process.env.PATH, TZ: "UTC" };
const created = [];
const suffix = randomBytes(6).toString("hex");
const source = `legacy_${suffix}_test`;
const restored = `restored_${suffix}_test`;

function urlFor(name) {
  const url = new URL(maintenance);
  url.pathname = `/${name}`;
  return url.href;
}

function run(tool, args, extra = {}, inputText, errorOutput = "inherit") {
  return execFileSync(tool, args, {
    cwd: temp,
    env: { ...env, ...extra },
    input: inputText,
    encoding: "utf8",
    stdio: ["pipe", "pipe", errorOutput],
    timeout: 45_000,
  }).trim();
}

function query(name, sql) {
  return run("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "--dbname", urlFor(name)], {}, sql);
}

function migrate(name, directory, errorOutput = "inherit") {
  return run("node", [path.join(backend, "database/migrate.js")], {
    DATABASE_URL: urlFor(name),
    MIGRATIONS_DIR: directory,
  }, undefined, errorOutput);
}

function assertIntegrity(name, migrationCount) {
  const [task, membership, avatar, setting, sprint, ledger] = query(name, `
    SELECT status || '|' || priority || '|' || extract(epoch from completed_at)::bigint
      FROM tasks WHERE title = 'Legacy completed task';
    SELECT count(*) FROM workspace_members;
    SELECT count(*) FROM users JOIN user_avatars ON users.id = user_avatars.user_id
      WHERE users.avatar LIKE '/users/%/avatar?v=%' AND user_avatars.data = 'AQID';
    SELECT value FROM settings WHERE key = 'legacy-setting';
    SELECT count(*) FROM sprints JOIN projects ON sprints.project_id = projects.id
      WHERE sprints.workspace_id = projects.workspace_id;
    SELECT count(*) FROM drizzle.__drizzle_migrations;
  `).split("\n");
  assert.equal(task, `done|high|${Date.parse("2024-02-29T12:00:00Z") / 1000}`);
  assert.equal(membership, "1");
  assert.equal(avatar, "1");
  assert.equal(setting, "preserved");
  assert.equal(sprint, "1");
  assert.equal(ledger, String(migrationCount));
}

async function withApi(name, entry, secret, callback) {
  const portProbe = net.createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  const closed = once(portProbe, "close");
  portProbe.close();
  await closed;

  const server = spawn("node", [entry], {
    cwd: temp,
    env: {
      ...env,
      NODE_ENV: "production",
      PORT: String(port),
      JWT_SECRET: secret,
      DATABASE_URL: urlFor(name),
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const finished = once(server, "exit");
  try {
    let health;
    for (let retry = 0; retry < 40 && !health; retry++) {
      if (server.exitCode !== null) throw new Error("API exited before responding to health");
      try {
        health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
      } catch (error) {
        if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
      }
      if (!health) await delay(250);
    }
    assert.ok(health, "API must answer health");
    return await callback(`http://127.0.0.1:${port}`, health);
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
    let timer;
    try {
      await Promise.race([
        finished,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            server.kill("SIGKILL");
            reject(new Error("Isolated API did not shut down gracefully"));
          }, 8000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

async function checkRestoredStartup(name, ready = true) {
  await withApi(name, currentEntry, cutoverSecret, async (_, health) => {
    assert.equal(health.status, ready ? 200 : 503, "API readiness must reflect the session schema");
    assert.equal((await health.json()).database, ready ? "up" : "down");
  });
}

function api(base, route, { token, body, method = "GET" } = {}) {
  return fetch(base + route, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
}

async function signIn(base) {
  const response = await api(base, "/auth/login", {
    method: "POST", body: { email: "fixture@example.test", password: fixturePassword },
  });
  assert.equal(response.status, 200, "Fixture account sign-in");
  const { access_token: token } = await response.json();
  assert.equal(typeof token, "string");
  return token;
}

async function connectSocket(base, token) {
  const socket = io(base, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
  try {
    await once(socket, "presence_snapshot", { signal: AbortSignal.timeout(6000) });
    return socket;
  } catch (error) {
    socket.disconnect();
    throw error;
  }
}

async function captureLegacySession() {
  const bcrypt = createRequire(import.meta.url)(path.join(repoRoot, "backend/node_modules/bcrypt"));
  const hash = await bcrypt.hash(fixturePassword, 10);
  assert.match(hash, /^\$2[aby]\$[.\/0-9A-Za-z$]+$/);
  query(source, `UPDATE users SET password = '${hash}' WHERE email = 'fixture@example.test'`);
  const copy = `precutover_${suffix}_test`;
  run("createdb", ["--maintenance-db", maintenance.href, copy]);
  created.push(copy);
  const snapshot = path.join(temp, "before-cutover.dump");
  run("pg_dump", ["--format=custom", "--file", snapshot, "--dbname", urlFor(source)]);
  run("pg_restore", ["--exit-on-error", "--dbname", urlFor(copy), snapshot]);
  assertIntegrity(copy, 10);
  assert.equal(query(copy, "SELECT count(*) FROM pg_class WHERE relname = 'auth_sessions'"), "0");
  let socket;
  try {
    const { token, base, disconnected } = await withApi(source, oldEntry, cutoverSecret, async (base, health) => {
      assert.equal(health.status, 200);
      const token = await signIn(base);
      assert.equal((await api(base, "/auth/me", { token })).status, 200);
      socket = await connectSocket(base, token);
      return { token, base, disconnected: once(socket, "disconnect", { signal: AbortSignal.timeout(6000) }) };
    });
    await disconnected;
    await assert.rejects(api(base, "/auth/me", { token }), "Stopped old upstream must be unreachable");
    return token;
  } finally {
    socket?.disconnect();
  }
}

async function checkCandidateCutover(legacyToken) {
  await withApi(source, currentEntry, cutoverSecret, async (a, aHealth) => {
    await withApi(source, currentEntry, cutoverSecret, async (b, bHealth) => {
      assert.equal(aHealth.status, 200);
      assert.equal(bHealth.status, 200);
      assert.equal((await api(a, "/auth/me", { token: legacyToken })).status, 401);
      assert.equal((await api(b, "/auth/me", { token: legacyToken })).status, 401);
      const token = await signIn(a);
      assert.equal((await api(b, "/auth/me", { token })).status, 200);
      const socket = await connectSocket(b, token);
      try {
        const result = await api(b, "/auth/refresh", { method: "POST", token });
        assert.equal(result.status, 200);
        const { access_token: rotated } = await result.json();
        const disconnected = once(socket, "disconnect", { signal: AbortSignal.timeout(6000) });
        assert.equal((await api(a, "/auth/logout", { method: "POST", token: rotated })).status, 204);
        await disconnected;
        assert.equal((await api(b, "/auth/me", { token })).status, 401);
        assert.equal((await api(b, "/auth/me", { token: rotated })).status, 401);
      } finally {
        socket.disconnect();
      }
    });
  });
}

try {
  const oldMigrations = path.join(temp, "migrations");
  fs.mkdirSync(path.join(oldMigrations, "meta"), { recursive: true });
  const journal = JSON.parse(fs.readFileSync(path.join(migrations, "meta/_journal.json"), "utf8"));
  const legacyEntries = journal.entries.filter(({ idx }) => idx <= 3);
  assert.equal(legacyEntries.length, 4);
  for (const { tag } of legacyEntries) {
    fs.copyFileSync(path.join(migrations, `${tag}.sql`), path.join(oldMigrations, `${tag}.sql`));
  }
  fs.writeFileSync(path.join(oldMigrations, "meta/_journal.json"), JSON.stringify({ ...journal, entries: legacyEntries }));
  for (const name of [source, restored]) {
    run("createdb", ["--maintenance-db", maintenance.href, name]);
    created.push(name);
  }

  migrate(source, oldMigrations);
  query(source, `
    INSERT INTO users (name, email, password, avatar)
      VALUES ('Fixture', 'fixture@example.test', 'fixture-not-a-password', 'data:image/png;base64,AQID');
    INSERT INTO workspaces (name, slug, owner_id) VALUES ('Fixture', 'legacy-fixture', 1);
    INSERT INTO workspace_members (workspace_id, user_id) VALUES (1, 1), (1, 1);
    INSERT INTO projects (name, workspace_id) VALUES ('Fixture project', 1);
    INSERT INTO sprints (name, project_id) VALUES ('Inherited workspace', 1);
    INSERT INTO settings (key, value) VALUES ('legacy-setting', 'preserved'), ('legacy-setting', 'duplicate');
    INSERT INTO tasks (title, workspace_id, project_id, status, priority, updated_at)
      VALUES ('Legacy completed task', 1, 1, 'Completed', 'HIGH', '2024-02-29 12:00:00');
  `);
  const beforeSessions = path.join(temp, "before-sessions");
  fs.mkdirSync(path.join(beforeSessions, "meta"), { recursive: true });
  const preSessionEntries = journal.entries.filter(({ idx }) => idx < 10);
  assert.equal(preSessionEntries.length, 10);
  for (const { tag } of preSessionEntries) {
    fs.copyFileSync(path.join(migrations, `${tag}.sql`), path.join(beforeSessions, `${tag}.sql`));
  }
  fs.writeFileSync(path.join(beforeSessions, "meta/_journal.json"), JSON.stringify({ ...journal, entries: preSessionEntries }));
  migrate(source, beforeSessions);
  assertIntegrity(source, preSessionEntries.length);
  const legacyToken = oldEntry ? await captureLegacySession() : undefined;
  await checkRestoredStartup(source, false);
  const failureFixture = path.join(temp, "failed-migration");
  fs.cpSync(beforeSessions, failureFixture, { recursive: true });
  const failedTag = "0010_fixture_failure";
  fs.writeFileSync(path.join(failureFixture, `${failedTag}.sql`),
    "CREATE TABLE phase6_cutover_probe (id integer);\n--> statement-breakpoint\nSELECT 1 / 0;");
  fs.writeFileSync(path.join(failureFixture, "meta/_journal.json"), JSON.stringify({
    ...journal, entries: [...preSessionEntries, { ...journal.entries[10], tag: failedTag }],
  }));
  assert.throws(() => migrate(source, failureFixture, "pipe"),
    (error) => typeof error?.stderr === "string" && /division by zero/i.test(error.stderr),
    "The injected PostgreSQL error must abort the migration");
  assertIntegrity(source, preSessionEntries.length);
  assert.equal(query(source, "SELECT count(*) FROM pg_class WHERE relname = 'phase6_cutover_probe'"), "0");
  migrate(source, migrations);
  assertIntegrity(source, journal.entries.length);
  if (legacyToken) {
    await checkCandidateCutover(legacyToken);
    console.log("Legacy API drain, fresh sign-in, two-replica refresh, logout and socket disconnection passed.");
  }

  const dump = path.join(temp, "backup.dump");
  run("pg_dump", ["--format=custom", "--file", dump, "--dbname", urlFor(source)]);
  run("pg_restore", ["--exit-on-error", "--dbname", urlFor(restored), dump]);
  migrate(restored, migrations);
  assertIntegrity(restored, journal.entries.length);
  await checkRestoredStartup(restored);
  console.log("Legacy 0003 upgrade, pre-0010 readiness denial, dump/restore, migration ledger and restored API health passed.");
} finally {
  for (const name of created.reverse()) {
    run("dropdb", ["--maintenance-db", maintenance.href, name]);
  }
  fs.rmSync(temp, { recursive: true, force: true });
}
