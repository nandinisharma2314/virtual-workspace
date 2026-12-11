# Performance report

The isolated PostgreSQL 18 run used temporary synthetic fixtures in one transaction. Statements ran sequentially within the benchmark, with no modeled concurrent users. Other local verification processes may affect wall-clock timings. Main-scan row counts below come from `EXPLAIN ANALYZE` and are more stable than elapsed times.

| Feature | Fixture | Previous or comparison query | Updated query | Plan impact |
| --- | --- | ---: | ---: | --- |
| File inventory | 250,000 rows, 100,000 visible | 260.453 ms unbounded | 0.525 ms keyset page | Bounded index scan returns 51 rows including the lookahead. |
| Deep file page | Offset 80,000 on that fixture | 67.957 ms offset | 0.525 ms keyset | Offset advances through 80,051 rows. Cursor visits 51 rows. |
| Chat preview | 200,000 rows, three selected channels | 133.186 ms distinct/sort | 0.610 ms lateral limit | The index returns one row per visible channel instead of sorting 30,000 matches. |
| First-account lookup | 250,000 synthetic accounts | 77.844 ms count | 0.171 ms bounded read | The advisory lock now protects a one-row existence check instead of a full count. |

Reproduce with `psql -X "$AUDIT_DATABASE_URL" -f qa/pagination-benchmark.sql` against a disposable database. The script touches only temporary tables and rolls back. Results are statement execution times from a synthetic fixture, with no measured median, tail latency, end-to-end throughput, CPU cost or production capacity. The previous audit recorded a smaller chat entry bundle path by deferring calling, video blur, emoji and Gantt features. That bundle result predates this dependency update and has no directly comparable baseline.

High-priority follow-up candidates are server-filtered list and search endpoints, reducing document body projection for inventory views, measuring activity feed and notification indexes with realistic selectivity, and testing Socket.IO backpressure with realistic clients.


## Phase 2 HTTP measurements

Run `QA_DATABASE_URL="$DISPOSABLE_DATABASE_URL" QA_RESULTS_DIR=/tmp/workspace-http-results node qa/run.mjs --only=performance` after building the backend. The mode registers an isolated account, creates a workspace project, seeds 10,000 synthetic tasks, and validates one warmup and 40 measured requests per route. The measured requests use four concurrent clients locally and include response reading and JSON decoding.

| Route | Median ms | P95 ms | P99 ms | Requests/s | Errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| `/dashboard` | 565.78 | 740.34 | 812.35 | 6.90 | 0 |
| `/projects/1` | 20.50 | 27.39 | 32.35 | 179.54 | 0 |
| `/tasks?projectId=1&limit=50` | 25.48 | 30.59 | 32.19 | 147.26 | 0 |
| `/reports/dashboard` | 230.98 | 304.50 | 356.57 | 16.74 | 0 |

The Dashboard payload totaled 45,197,000 bytes over 40 requests, about 1.13 MB per response. Its payload and P95 are a clear optimization target; preserve full roadmap access by adding a bounded preview or separate pageable read. Reports took approximately 305 ms P95 despite small responses. This is a single synthetic local run. P99 here is effectively the sample maximum. CPU, memory, browser paint timings and production concurrency were not measured. The QA fixture did not compare a pre-change build.

## Phase 3 workload and calendar query comparison

The same QA harness ran both builds locally with 10,000 synthetic tasks, four concurrent clients and 40 measured requests per route. Each run used a new workspace in the same disposable database. The workload query now returns one row per assignee and raw status. A separate calendar query returns dated tasks only. The fixture has one assignee, two statuses and zero due dates, so those reads return two workload rows and zero task deadline rows instead of 10,000 combined rows. The personal roadmap still serializes all task cards.

| Build | Median | P95 | P99 | Bytes per dashboard response | Requests/s | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Phase 3 before query change | 721.78 ms | 962.58 ms | 1,017.85 ms | 1,130,455 | 5.47 | 0 |
| Phase 3 after query change | 569.87 ms | 751.41 ms | 944.98 ms | 1,141,041 | 6.96 | 0 |

Separate local runs vary. The after P95 is close to the historical 740.34 ms measurement and both optimization targets remain open. Small payload differences include timestamp and fixture identifier differences. No CPU, memory, compression or query execution time measurements were captured in this comparison. A pageable roadmap and date-scoped calendar follow-up should retain full task access and preserve statistics.

## Phase 4 roadmap pagination

The initial Dashboard response was 1,141,041 bytes at 10,000 tasks in the paired legacy route. The roadmap value accounted for 1,139,234 bytes. Channel previews contributed 681 bytes; stats, progress, overview and workload contributed 909 bytes. This synthetic fixture has no deadlines or meetings, so the calendar value was 2 bytes. Twenty, 30 and 50 cards per column used 4,975, 7,215 and 11,712 bytes respectively for the roadmap-only response. The initial UI uses 20 cards per column.

The local benchmark ran on an Intel Core i5-1240P with Node 26.12.1 and PostgreSQL 18.6. The final paired run uses the same build, synthetic workspace, data distribution, scope, four clients, one warmup and 40 reads per route. Each line compares the legacy contract with the opt-in paged contract. The warmup verifies summary equality and each measured read checks the expected roadmap count or page length. Gzip is an offline estimate against the warmup response. Request times include network, reading and JSON decoding on the client.

| Scope | Tasks | Legacy median / P95 / P99 ms | Paged median / P95 / P99 ms | Legacy → paged bytes | Paged gzip bytes | Next page bytes | Paged req/s | Errors across three routes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Owner | 100 | 56.35 / 113.52 / 136.14 | 46.39 / 69.66 / 72.36 | 13,325 → 6,093 | 981 | 2,412 | 82.25 | 0 |
| Owner | 1,000 | 99.14 / 128.67 / 182.54 | 50.1 / 73.6 / 82.66 | 115,033 → 6,100 | 985 | 2,413 | 72.97 | 0 |
| Owner | 10,000 | 526.2 / 692.67 / 814.52 | 70.93 / 89.04 / 112.21 | 1,141,041 → 6,107 | 987 | 2,414 | 52.32 | 0 |
| Owner | 50,000 | 2359.19 / 3109.68 / 3567.38 | 178.58 / 210.1 / 280.55 | 5,783,517 → 6,114 | 989 | 2,415 | 21.3 | 0 |
| Owner | 100,000 | 4714.14 / 5890.3 / 6975.55 | 310.5 / 427.1 / 490.68 | 11,591,049 → 6,156 | 991 | 2,436 | 11.78 | 0 |
| Restricted | 10,000 | 541.26 / 798.41 / 964.88 | 103.39 / 114.2 / 125.7 | 1,151,048 → 6,156 | 994 | 2,435 | 37.81 | 0 |

The sampled 50,000-task PostgreSQL keyset used the existing primary-key index, read three shared buffers and executed in 0.257 ms. The scoped status count used the existing assignee index and executed in 40.184 ms on that sample. These plans are representative probes rather than timings for all queries in the request. No index migration was justified by those samples. The paged owner Dashboard service issues 13 explicit queries, plus guard queries. The restricted Dashboard skips the workspace-wide workload query. A next page uses two queries, one for its rows and one for totals. Both counts derive from the service implementation. Per-request database trace, serialization, CPU, memory and browser render timing were not collected.

Reproduce with `QA_ROADMAP_BENCHMARK_ONLY=1 QA_BENCHMARK_TASKS=10000 QA_DATABASE_URL="$DISPOSABLE_DATABASE_URL" QA_RESULTS_DIR=/tmp/dashboard-benchmark node qa/run.mjs --only=performance`. Set `QA_BENCHMARK_ROLE=member` for the restricted-member comparisons. The 10,000-task target was met for this distribution. Dense calendar dates and meetings still have an unbounded response, and the 100,000-task tail remains above 250 ms.

The additional `QA_BENCHMARK_DATED=1` owner fixture placed deadlines on 2,500 of 10,000 tasks. Its paired P95 was 883.01 ms legacy and 155.14 ms paged, with zero errors. Payload fell from 1,565,455 to 441,358 bytes. Calendar JSON alone was 434,727 bytes in both responses. A date-scoped calendar query is the next measured payload opportunity.

## Phase 5 date-scoped dashboard agenda

The Dashboard now opts into the separate day agenda. The comparison holds roadmap pagination constant and uses 40 reads per route, four workers and the same local PostgreSQL and API. One quarter of tasks have deadlines over multiple weeks. The old paged Dashboard returns all calendar events. The new initial response leaves calendar detail to the selected-day read. The benchmark checks equality of workload, progress, statistics and upcoming previews.

| Dated tasks / total | Prior initial P95 | Day-scoped initial P95 | Initial bytes before → after | Selected-day P95 | Selected-day bytes | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 / 400 | 82.01 ms | 56.42 ms | 24,082 → 6,809 | 15.82 ms | 121 | 0 |
| 1,000 / 4,000 | 79.84 ms | 57.64 ms | 180,540 → 6,816 | 15.06 ms | 121 | 0 |
| 2,500 / 10,000 | 136.75 ms | 76.14 ms | 441,541 → 6,816 | 17.43 ms | 121 | 0 |
| 10,000 / 40,000 | 427.40 ms | 180.54 ms | 1,754,048 → 6,823 | 28.75 ms | 121 | 0 |

The agenda uses one scoped SQL statement after authorization. Meeting ranges use separate start and end timezone offsets. Deadlines use their stored UTC calendar date. Both are start-inclusive and end-exclusive. The agenda returns 20 results with continuation in kind, exact timestamp and ID order. The widget groups meetings by their start day as before. Full calendar interactions remain on the existing separate route. The selected-day API timings are local HTTP timings rather than browser rendering or month-switch latency.

The legacy unbounded Dashboard is still used by QA and benchmark comparisons. The application Home opts into both bounded contracts. No other in-repository production consumer of the legacy Dashboard contract was found. External consumers are unconfirmed. A per-user limit of 180 requests per minute per backend replica now applies to the initial route. Retain the legacy response until telemetry and consumer confirmation support versioned retirement.

Reproduce with the existing benchmark command and add QA_BENCHMARK_DATED=1 and QA_BENCHMARK_CALENDAR=1. QA_BENCHMARK_DENSE_DAY=1 puts dated records on a single day. Separate CPU, serialization and browser paint measurements remain open.

On the separate single-day fixture, the prior paged Dashboard measured 208.45 ms P95 and 441,545 bytes. The new initial response measured 80.14 ms P95 and 6,820 bytes. The selected-day page returned 20 of 2,500 events with a continuation, at 24.33 ms P95 and 1,956 bytes. All requests passed. The browser QA run shared the host during this supplemental comparison. The PostgreSQL deadline-branch probe scanned the workspace index, used a 26 KB top-N sort and executed in 4.117 ms on that fixture. This sample did not justify adding a date index.
