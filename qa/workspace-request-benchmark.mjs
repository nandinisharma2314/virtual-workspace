import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { api, check, config, join, register, requireTestDatabase, section } from "./lib.mjs";

export async function runWorkspaceBenchmark({ databaseUrl }) {
  requireTestDatabase(databaseUrl);
  const database = new URL(databaseUrl);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(database.hostname), "Use a disposable loopback database");

  const owner = await register("benchmark");
  const ws = owner.workspaceId;
  const restricted = process.env.QA_BENCHMARK_ROLE === "member";
  const viewer = restricted ? await register("benchmark-member") : owner;
  if (restricted) await join(owner, viewer);
  const request = { as: viewer, ws };
  const created = await api("POST", "/projects", { as: owner, ws, body: { name: "Synthetic benchmark project" } });
  assert.equal(created.status, 201);
  const project = created.body.id;
  for (const id of [owner.id, viewer.id, ws, project]) assert.ok(Number.isSafeInteger(id) && id > 0);

  const fixtureTasks = Number(process.env.QA_BENCHMARK_TASKS ?? 10_000);
  const dated = process.env.QA_BENCHMARK_DATED === "1";
  const compareCalendar = process.env.QA_BENCHMARK_CALENDAR === "1";
  const denseDay = process.env.QA_BENCHMARK_DENSE_DAY === "1";
  assert.ok(!compareCalendar || dated, "Calendar comparison requires dated fixture tasks");
  const sampledDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const dueExpression = denseDay
    ? `CASE WHEN n % 4 = 0 THEN '${sampledDate}T00:00:00.000Z'::timestamptz END`
    : `CASE WHEN n % 4 = 0 THEN '${sampledDate}T00:00:00.000Z'::timestamptz + (CASE WHEN n < 20 THEN n / 4 - 1 ELSE 9 + n % 60 END) * interval '1 day' END`;
  assert.ok(Number.isInteger(fixtureTasks) && fixtureTasks >= 100 && fixtureTasks <= 100_000);
  execFileSync("psql", ["-Xq", "--dbname", databaseUrl, "-v", "ON_ERROR_STOP=1"], {
    input: `
      INSERT INTO tasks (title, workspace_id, project_id, creator_id, assignee_id, status, completed_at, due_date)
      SELECT 'Synthetic task ' || n, ${ws}, ${project}, ${owner.id}, ${viewer.id},
        CASE WHEN n % 3 = 0 THEN 'done' ELSE 'todo' END,
        CASE WHEN n % 3 = 0 THEN now() END,
        ${dated ? dueExpression : "NULL"}
      FROM generate_series(1, ${fixtureTasks}) AS n;
      ANALYZE tasks;
    `,
    stdio: ["pipe", "ignore", "inherit"],
  });

  const concurrency = 4;
  const requestCount = 40;
  const legacy = await api("GET", "/dashboard", request);
  assert.equal(legacy.status, 200);
  const expected = legacy.body;
  const initial = await api("GET", "/dashboard?roadmap=paged", request);
  assert.equal(initial.status, 200);
  for (const field of ["stats", "projectProgress", "tasksOverview", "teamWorkload", "calendarData", "upcomingEventsCard"]) {
    assert.deepEqual(initial.body[field], expected[field], field);
  }
  const dayDashboard = "/dashboard?roadmap=paged&calendar=day";
  const dayRoute = `/dashboard/calendar?day=${sampledDate}`;
  if (compareCalendar) {
    const summary = await api("GET", dayDashboard, request);
    assert.equal(summary.status, 200);
    for (const field of ["stats", "projectProgress", "tasksOverview", "teamWorkload", "upcomingEventsCard"]) {
      assert.deepEqual(summary.body[field], initial.body[field], field);
    }
    assert.deepEqual(summary.body.calendarData, []);
    const day = await api("GET", dayRoute, request);
    assert.equal(day.status, 200);
    const expectedDayCount = expected.calendarData.filter(({ date }) => date === sampledDate).length;
    assert.equal(expectedDayCount, denseDay ? Math.floor(fixtureTasks / 4) : 1);
    assert.equal(day.body.events.length, Math.min(20, expectedDayCount));
    assert.equal(Boolean(day.body.nextCursor), expectedDayCount > 20);
  }
  for (const limit of [20, 30, 50]) {
    const response = await api("GET", `/dashboard/roadmap?limit=${limit}`, request);
    assert.equal(response.status, 200);
    assert.ok(response.body.every((column) => column.tasks.length <= limit));
    console.log(`Roadmap previews at ${limit} cards: ${Buffer.byteLength(response.text)} bytes`);
  }
  const cursor = initial.body.roadmap[0].nextCursor;
  assert.ok(cursor);
  const fields = (response) => Object.fromEntries(Object.entries(response.body).map(([key, value]) =>
    [key, Buffer.byteLength(JSON.stringify(value))]));
  const endpoints = [
    ["/dashboard", (body) => body.roadmap.reduce((n, column) => n + column.tasks.length, 0) === fixtureTasks],
    ["/dashboard?roadmap=paged", (body) =>
      body.roadmap.reduce((n, column) => n + column.count, 0) === fixtureTasks &&
      body.roadmap.every((column) => column.tasks.length <= 20)],
    [`/dashboard/roadmap?column=todo&cursor=${cursor}`, (body) => body.length === 1 &&
      body[0].count === fixtureTasks - Math.floor(fixtureTasks / 3) && body[0].tasks.length === 20],
    ...(compareCalendar ? [
      [dayDashboard, (body) => body.calendarData?.length === 0 &&
        body.roadmap.reduce((n, column) => n + column.count, 0) === fixtureTasks],
      [dayRoute, (body) => body.events?.length === (denseDay ? 20 : 1) &&
        Boolean(body.nextCursor) === denseDay],
    ] : []),
    ...(!restricted && process.env.QA_ROADMAP_BENCHMARK_ONLY !== "1" ? [[`/projects/${project}`, (body) => body.totalTasks === fixtureTasks],
    [`/tasks?projectId=${project}&limit=50`, (body) => Array.isArray(body) && body.length === 50],
    ["/reports/dashboard", (body) => body.kpis?.tasksCompleted === Math.floor(fixtureTasks / 3)]] : []),
  ];
  const results = [];
  section("Synthetic HTTP benchmark");
  for (const [route, correct] of endpoints) {
    const warmup = await api("GET", route, request);
    assert.ok(warmup.status === 200 && correct(warmup.body), `Invalid warmup result for ${route}`);
    const latencies = [];
    let errors = 0;
    let bytes = 0;
    const started = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
      for (let index = worker; index < requestCount; index += concurrency) {
        const sent = performance.now();
        try {
          const response = await api("GET", route, request);
          if (response.status !== 200 || !correct(response.body)) errors++;
          bytes += Buffer.byteLength(response.text);
        } catch (error) {
          errors++;
          console.error(`Request failed for ${route}:`, error instanceof Error ? error.message : String(error));
        } finally {
          latencies.push(performance.now() - sent);
        }
      }
    }));
    const elapsedMs = performance.now() - started;
    latencies.sort((a, b) => a - b);
    const percentile = (p) => Number(latencies[Math.ceil(requestCount * p) - 1].toFixed(2));
    results.push({
      route: route.split("&cursor=")[0], requestCount, concurrency, errors, responseBytes: bytes, gzipSampleBytes: gzipSync(warmup.text).length,
      medianMs: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
      requestsPerSecond: Number((requestCount * 1000 / elapsedMs).toFixed(2)),
    });
    check(`${route} returned correct results`, errors === 0, `${errors} failures`);
  }
  fs.mkdirSync(config.resultsDir, { recursive: true });
  fs.writeFileSync(path.join(config.resultsDir, "performance.json"), JSON.stringify({ fixtureTasks, dated, scope: restricted ? "member" : "owner", originalFields: fields(legacy), pagedFields: fields(initial), results }, null, 2));
}
