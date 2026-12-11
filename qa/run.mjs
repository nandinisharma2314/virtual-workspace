// Runs the QA suites the way a real deployment works: migrates a throwaway *_test database,
// starts the built API, workspace app and admin console, then drives them over HTTP, sockets
// and a real browser. See README.md.
//
//   QA_DATABASE_URL=postgresql://user:pass@localhost:5432/nannex_qa_test node run.mjs [--fresh] [--build] [--only=api|ui]
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureMail, config, getResults, requireTestDatabase, sleep } from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.split("=")[1];

const databaseUrl = process.env.QA_DATABASE_URL;
const databaseName = requireTestDatabase(databaseUrl);
const port = (url) => new URL(url).port;

// Servers get this environment and nothing else, and start outside the app folders, so no local
// .env file (real storage or mail credentials) is ever loaded.
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "nannex-qa-"));
const jwtSecret = crypto.randomBytes(32).toString("hex");
const baseEnv = { PATH: process.env.PATH, HOME: workDir, NO_COLOR: "1", NEXT_TELEMETRY_DISABLED: "1" };
const apiEnv = {
  ...baseEnv,
  // Not "production": uploads use local storage and emails are printed for the mailbox.
  NODE_ENV: "development",
  DATABASE_URL: databaseUrl,
  JWT_SECRET: jwtSecret,
  PORT: port(config.apiUrl),
  FRONTEND_URL: config.appUrl,
  ADMIN_URL: config.adminUrl,
  // Each simulated person sends their own X-Forwarded-For address.
  TRUST_PROXY: "true",
  LOCAL_UPLOAD_DIR: path.join(workDir, "uploads"),
};

function recreateDatabase() {
  const maintenance = new URL(databaseUrl);
  maintenance.pathname = "/postgres";
  if (!/^[A-Za-z0-9_]+$/.test(databaseName)) throw new Error("Unexpected database name");
  console.log(`Recreating database ${databaseName}`);
  execFileSync(
    "psql",
    [maintenance.toString(), "-v", "ON_ERROR_STOP=1", "-q",
      "-c", `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
      "-c", `CREATE DATABASE "${databaseName}"`],
    { stdio: "inherit" },
  );
}

function build() {
  const publicEnv = { ...process.env, NEXT_PUBLIC_API_URL: config.apiUrl, NEXT_PUBLIC_APP_URL: config.appUrl };
  const steps = [["backend", ["run", "build"]], ["frontend", ["run", "build"]], ["admin-panel", ["run", "build"]]];
  for (const [app, command] of steps) {
    console.log(`Building ${app}`);
    execFileSync("npm", command, { cwd: path.join(root, app), env: publicEnv, stdio: ["ignore", "ignore", "inherit"] });
  }
}

/** The standalone server serves static files only when they are copied next to it. */
function prepareStandalone(app) {
  const dir = path.join(root, app, ".next", "standalone");
  if (!fs.existsSync(path.join(dir, "server.js"))) {
    throw new Error(`${app} has no standalone build; run with --build (NEXT_PUBLIC_API_URL must be ${config.apiUrl})`);
  }
  fs.cpSync(path.join(root, app, ".next", "static"), path.join(dir, ".next", "static"), { recursive: true });
  const publicDir = path.join(root, app, "public");
  if (fs.existsSync(publicDir)) fs.cpSync(publicDir, path.join(dir, "public"), { recursive: true });
  return dir;
}

const servers = [];
let dashboardUpstream;
function start(name, script, env, cwd, onOutput) {
  const child = spawn("node", [script], { env, cwd, stdio: ["ignore", "pipe", "pipe"] });
  const log = fs.createWriteStream(path.join(workDir, `${name}.log`));
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      log.write(chunk);
      onOutput?.(chunk.toString());
    });
  }
  child.on("exit", (code) => {
    if (!stopping) console.error(`${name} exited early with code ${code}; see ${workDir}/${name}.log`);
  });
  servers.push(child);
}

let stopping = false;
function stopServers() {
  stopping = true;
  for (const child of servers) child.kill("SIGTERM");
  dashboardUpstream?.close();
}
process.on("exit", stopServers);

async function controllableDashboardUpstream() {
  let available = false;
  dashboardUpstream = createServer(async (request, response) => {
    const headers = new Headers();
    for (const name of ["authorization", "x-workspace-id"]) {
      const value = request.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    if (!available || request.method !== "GET" || !["/dashboard", "/auth/me"].includes(url.pathname)) {
      response.writeHead(503, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "Local fixture: Dashboard upstream unavailable" }));
      return;
    }
    try {
      const upstream = await fetch(config.apiUrl + url.pathname + url.search, {
        headers,
        signal: AbortSignal.timeout(7000),
      });
      const body = await upstream.text();
      response.writeHead(upstream.status, { "Content-Type": "application/json" });
      response.end(body);
    } catch {
      response.writeHead(503);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    dashboardUpstream.once("error", reject);
    dashboardUpstream.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${dashboardUpstream.address().port}`,
    setAvailable(value) {
      available = value;
    },
  };
}

async function waitFor(url, label, ms = 45_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      // not listening yet
    }
    await sleep(300);
  }
  throw new Error(`${label} did not start at ${url}; see logs in ${workDir}`);
}

function writeReport() {
  const results = getResults();
  const failed = results.filter((r) => !r.ok);
  fs.mkdirSync(config.resultsDir, { recursive: true });
  fs.writeFileSync(path.join(config.resultsDir, "latest.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    console.log("\nFailed:");
    for (const f of failed) console.log(`  ✗ [${f.section}] ${f.name}\n      ${f.detail}`);
  }
  return failed.length;
}

let failures = 1;
try {
  if (args.includes("--fresh")) recreateDatabase();
  if (args.includes("--build")) build();

  execFileSync("node", [path.join(root, "backend/dist/database/migrate.js")], { env: apiEnv, cwd: workDir, stdio: "ignore" });
  start("api", path.join(root, "backend/dist/main.js"), apiEnv, workDir, captureMail);
  await waitFor(`${config.apiUrl}/health`, "API");

  const context = { jwtSecret, databaseUrl };
  if (only === "performance") {
    const { runWorkspaceBenchmark } = await import("./workspace-request-benchmark.mjs");
    await runWorkspaceBenchmark(context);
  }
  if (only !== "ui" && only !== "performance") {
    const { runApiSuite } = await import("./api-suite.mjs");
    await runApiSuite(context);
  }
  if (only !== "api" && only !== "performance") {
    const appDir = prepareStandalone("frontend");
    const adminDir = prepareStandalone("admin-panel");
    start("app", "server.js", { ...baseEnv, NODE_ENV: "production", PORT: port(config.appUrl), HOSTNAME: "127.0.0.1", INTERNAL_API_URL: config.apiUrl }, appDir);
    start("admin", "server.js", { ...baseEnv, NODE_ENV: "production", PORT: port(config.adminUrl), HOSTNAME: "127.0.0.1" }, adminDir);
    const outage = await controllableDashboardUpstream();
    context.setDashboardUpstreamAvailable = outage.setAvailable;
    start("app-outage", "server.js", { ...baseEnv, NODE_ENV: "production", PORT: port(config.outageAppUrl), HOSTNAME: "127.0.0.1", INTERNAL_API_URL: outage.url }, appDir);
    await waitFor(`${config.appUrl}/login`, "Workspace app");
    await waitFor(`${config.outageAppUrl}/login`, "Workspace app (outage copy)");
    await waitFor(`${config.adminUrl}/`, "Admin console");
    const { runUiSuite } = await import("./ui-suite.mjs");
    await runUiSuite(context);
  }
  failures = writeReport();
  // Server logs are only worth keeping when something failed.
  if (failures) console.log(`Server logs: ${workDir}`);
  else process.on("exit", () => fs.rmSync(workDir, { recursive: true, force: true }));
} catch (err) {
  console.error(err);
  writeReport();
} finally {
  stopServers();
}
process.exit(failures ? 1 : 0);
