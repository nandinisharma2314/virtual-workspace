// Shared helpers for the QA suites: configuration, the *_test database guard, an HTTP client
// that acts like many different people, the mailbox (emails the API logs in development),
// sockets, and the pass/fail record.
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";

export const config = {
  apiUrl: process.env.QA_API_URL ?? "http://localhost:3101",
  appUrl: process.env.QA_APP_URL ?? "http://localhost:3100",
  adminUrl: process.env.QA_ADMIN_URL ?? "http://localhost:3102",
  outageAppUrl: process.env.QA_OUTAGE_APP_URL ?? "http://localhost:3103",
  resultsDir: process.env.QA_RESULTS_DIR ?? fileURLToPath(new URL("./results/", import.meta.url)),
  chrome: process.env.QA_CHROME ?? "/usr/bin/google-chrome-stable",
};

/** Name of the database in a postgres URL; refuses anything not ending in _test. */
export function requireTestDatabase(url) {
  if (!url) throw new Error("QA_DATABASE_URL is required (a postgres URL whose database name ends in _test)");
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!/_test$/.test(name)) {
    throw new Error(`Refusing to run QA against "${name}": the database name must end in _test`);
  }
  return name;
}

// ---------------------------------------------------------------------------------------------
// Results

const results = [];
let currentSection = "";

export function section(name) {
  currentSection = name;
  console.log(`\n── ${name}`);
}

/** Records one check. `detail` explains a failure (status codes, bodies). */
export function check(name, ok, detail = "") {
  results.push({ section: currentSection, name, ok: Boolean(ok), detail: ok ? "" : String(detail).slice(0, 400) });
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok || !detail ? "" : `\n      ${String(detail).slice(0, 400)}`}`);
  return Boolean(ok);
}

/** Runs a group of checks; an exception counts as one failed check instead of stopping the run. */
export async function scenario(name, fn) {
  try {
    await fn();
  } catch (err) {
    check(`${name} (crashed)`, false, err?.stack ?? err);
  }
}

export function getResults() {
  return results;
}

// ---------------------------------------------------------------------------------------------
// HTTP

/** A per-person client address, so per-IP limits behave as they would for real visitors. */
let ipCounter = 10;
export function nextClientIp() {
  ipCounter += 1;
  return `10.77.${Math.floor(ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;
}

/**
 * Calls the API. `as` is a user ({ token, ip }) or omitted for anonymous calls; `ws` sets the
 * workspace header. Returns { status, body, text, headers }.
 */
export async function api(method, path, { as, ws, body, headers = {}, raw, ip } = {}) {
  const res = await fetch(config.apiUrl + path, {
    method,
    headers: {
      ...(body !== undefined && raw === undefined ? { "Content-Type": "application/json" } : {}),
      ...(as?.token ? { Authorization: `Bearer ${as.token}` } : {}),
      ...(ws !== undefined ? { "x-workspace-id": String(ws) } : {}),
      "X-Forwarded-For": ip ?? as?.ip ?? "10.77.0.1",
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

export const run = Date.now().toString(36);
export const PASSWORD = "Qa-password-123!";
let userCounter = 0;

/** Signs up a new person; returns { id, name, email, token, workspaceId, ip }. */
export async function register(label, extra = {}) {
  userCounter += 1;
  const email = `qa_${label}_${userCounter}_${run}@qa.test`.toLowerCase();
  const name = extra.name ?? `QA ${label} ${userCounter}`;
  const ip = nextClientIp();
  const res = await api("POST", "/auth/register", { body: { name, email, password: PASSWORD, ...extra }, ip });
  if (res.status !== 201) throw new Error(`register ${label}: ${res.status} ${res.text}`);
  return { id: res.body.user.id, name, email, token: res.body.access_token, workspaceId: res.body.activeWorkspaceId, ip };
}

export async function login(user, password = PASSWORD, ip = user.ip) {
  return api("POST", "/auth/login", { body: { email: user.email, password }, ip });
}

// Workspaces no longer seed built-in roles; create the named role on demand.
const ROLE_FIXTURES = {
  Manager: [
    "members:invite", "members:assign_role", "projects:create", "projects:read_all",
    "projects:edit", "projects:assign", "boards:create", "boards:read_all",
    "boards:edit", "boards:delete", "tasks:create", "tasks:read_all",
    "tasks:edit_all", "tasks:assign", "sprints:manage", "teams:manage",
    "channels:create", "files:manage", "files:delete_any", "documents:manage",
    "documents:delete_any", "meetings:create", "meetings:manage", "reports:view",
  ],
  "Team Lead": [
    "projects:read_all", "projects:assign", "boards:create", "boards:read_all",
    "boards:edit", "tasks:create", "tasks:read_all", "tasks:edit_all",
    "tasks:assign", "sprints:manage", "channels:create", "files:manage",
    "documents:manage", "meetings:create", "meetings:manage", "reports:view",
  ],
  "Normal Employee": [
    "projects:read_assigned", "boards:read_all", "tasks:create",
    "tasks:read_assigned", "tasks:edit_assigned", "files:manage",
    "documents:manage", "meetings:create",
  ],
};
const roleCreations = new Map();
export async function roleIdOf(owner, roleName, ws = owner.workspaceId) {
  const key = `${ws}:${roleName}`;
  if (roleCreations.has(key)) return roleCreations.get(key);
  const pending = (async () => {
    const res = await api("GET", `/workspaces/${ws}/roles`, { as: owner });
    const role = Array.isArray(res.body) ? res.body.find((r) => r.name === roleName) : null;
    if (role) return role.id;
    const permissions = roleName === "Admin"
      ? (await api("GET", "/workspaces/permissions", { as: owner })).body.map((p) => p.key)
      : (ROLE_FIXTURES[roleName] ?? []);
    const created = await api("POST", `/workspaces/${ws}/roles`, {
      as: owner,
      body: { name: roleName, permissions },
    });
    if (created.status !== 201) throw new Error(`create role ${roleName}: ${created.status} ${created.text}`);
    return created.body.id;
  })();
  roleCreations.set(key, pending);
  return pending;
}

/** Invites `member` into `owner`'s workspace and accepts with the token from the invitation. */
export async function join(owner, member, roleName = "Normal Employee", ws = owner.workspaceId) {
  const invite = await api("POST", `/workspaces/${ws}/invites`, {
    as: owner,
    body: { email: member.email, roleId: await roleIdOf(owner, roleName, ws) },
  });
  if (invite.status !== 201) throw new Error(`invite: ${invite.status} ${invite.text}`);
  const accepted = await api("POST", "/workspaces/invites/accept", { as: member, body: { token: invite.body.token } });
  if (accepted.status !== 201) throw new Error(`accept: ${accepted.status} ${accepted.text}`);
  return invite.body;
}

// ---------------------------------------------------------------------------------------------
// Mailbox: in development the API prints every email it would send.

const mail = [];

/** Feeds API log output in; complete email previews are parsed into the mailbox. */
export function captureMail(chunk) {
  captureMail.buffer = (captureMail.buffer ?? "") + chunk;
  const pattern = /\[DEV EMAIL PREVIEW - ([^\]]+)\]\s*\nTo: (\S+)\n([\s\S]*?)\n={20,}/g;
  let match;
  let consumed = 0;
  while ((match = pattern.exec(captureMail.buffer))) {
    mail.push({ kind: match[1], to: match[2].toLowerCase(), body: match[3], links: match[3].match(/https?:\/\/[^\s"'<>]+/g) ?? [] });
    consumed = pattern.lastIndex;
  }
  if (consumed) captureMail.buffer = captureMail.buffer.slice(consumed);
}

/** Waits for an email to `to` whose link contains `linkPart`; returns that link. */
export async function waitForLink(to, linkPart, ms = 5000, previousLink) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    for (let i = mail.length - 1; i >= 0; i -= 1) {
      const email = mail[i];
      if (email.to !== to.toLowerCase()) continue;
      const link = email.links.find((l) => l !== previousLink && l.includes(linkPart));
      if (link) return link;
    }
    await sleep(100);
  }
  return null;
}

export const tokenFromLink = (link) => (link ? new URL(link).searchParams.get("token") ?? link.split("/").pop() : null);

// ---------------------------------------------------------------------------------------------
// Tokens, sockets, misc

/** An HS256 token, for forged-session checks. */
export function signToken(payload, secret) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}`;
  return `${head}.${crypto.createHmac("sha256", secret).update(head).digest("base64url")}`;
}

export function connect(user, { timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = io(config.apiUrl, {
      auth: { token: user.token },
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      extraHeaders: { "X-Forwarded-For": user.ip },
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("socket did not connect"));
    }, timeout);
    socket.once("presence_snapshot", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/** The first matching event, or null after `ms`. */
export function nextEvent(socket, event, match = () => true, ms = 2000) {
  return new Promise((resolve) => {
    const handler = (payload) => {
      if (!match(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(null);
    }, ms);
    socket.on(event, handler);
  });
}

/** Resolves true when the socket is disconnected within `ms`. */
export function disconnectedWithin(socket, ms = 3000) {
  if (!socket.connected) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    socket.once("disconnect", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Short description of a response for failure details. */
export const describe = (res) => `${res.status} ${typeof res.body === "string" ? res.body.slice(0, 200) : JSON.stringify(res.body).slice(0, 200)}`;
