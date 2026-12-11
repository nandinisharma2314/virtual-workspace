\set ON_ERROR_STOP on
-- Run with psql -X -f qa/pagination-benchmark.sql against an isolated database.
-- Everything below lives in one transaction and touches only temporary tables.
BEGIN;
CREATE TEMP TABLE pagination_sample (
  id integer PRIMARY KEY,
  workspace_id integer NOT NULL,
  project_id integer,
  channel_id text,
  created_at timestamptz NOT NULL,
  name text NOT NULL
);
INSERT INTO pagination_sample
SELECT id, 1 + id % 2, id % 12,
       CASE WHEN id % 5 = 0 THEN 'attachment' END,
       '2026-01-01T00:00:00Z'::timestamptz + (id / 3) * interval '1 microsecond',
       'Synthetic file ' || id
FROM generate_series(1, 250000) AS id;
CREATE INDEX ON pagination_sample (workspace_id);
ANALYZE pagination_sample;

\echo Unbounded pre-pagination workspace list
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT id, name, created_at FROM pagination_sample
WHERE workspace_id = 1 AND channel_id IS NULL
ORDER BY created_at DESC;

CREATE INDEX pagination_sample_workspace_page_idx
ON pagination_sample (workspace_id, created_at DESC, id DESC)
WHERE channel_id IS NULL;

\echo Deep page using OFFSET and the matching index
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT id, name, created_at FROM pagination_sample
WHERE workspace_id = 1 AND channel_id IS NULL
ORDER BY created_at DESC, id DESC OFFSET 80000 LIMIT 51;

SELECT created_at AS cursor_at, id AS cursor_id FROM pagination_sample
WHERE workspace_id = 1 AND channel_id IS NULL
ORDER BY created_at DESC, id DESC OFFSET 79999 LIMIT 1
\gset

\echo Same page using the keyset cursor
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT id, name, created_at FROM pagination_sample
WHERE workspace_id = 1 AND channel_id IS NULL
  AND (created_at, id) < (:'cursor_at'::timestamptz, :cursor_id::integer)
ORDER BY created_at DESC, id DESC LIMIT 51;
CREATE TEMP TABLE preview_sample (
  id integer PRIMARY KEY,
  channel_id text NOT NULL,
  created_at timestamptz NOT NULL,
  content text NOT NULL
);
INSERT INTO preview_sample
SELECT (channel - 1) * 10000 + item, 'bench-' || channel,
       '2026-01-01T00:00:00Z'::timestamptz + item * interval '1 second',
       'Synthetic message'
FROM generate_series(1, 20) AS channel CROSS JOIN generate_series(1, 10000) AS item;
CREATE INDEX ON preview_sample (channel_id);
ANALYZE preview_sample;

\echo Previous channel preview query for three channels
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT DISTINCT ON (channel_id) channel_id, content, created_at
FROM preview_sample
WHERE channel_id IN ('bench-1', 'bench-2', 'bench-3')
ORDER BY channel_id, created_at DESC;

CREATE INDEX preview_sample_page_idx ON preview_sample (channel_id, created_at DESC, id DESC);

\echo Index-backed channel preview query for the same channels
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT selected.channel_id, latest.content, latest.created_at
FROM (VALUES ('bench-1'), ('bench-2'), ('bench-3')) selected(channel_id)
LEFT JOIN LATERAL (
  SELECT content, created_at FROM preview_sample
  WHERE channel_id = selected.channel_id
  ORDER BY created_at DESC, id DESC LIMIT 1
) latest ON true;

CREATE TEMP TABLE signup_sample (id integer PRIMARY KEY);
INSERT INTO signup_sample SELECT generate_series(1, 250000);
ANALYZE signup_sample;

\echo Previous first-account check inside the signup lock
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT count(*)::int FROM signup_sample;

\echo Bounded first-account check
EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
SELECT id FROM signup_sample LIMIT 1;

ROLLBACK;
