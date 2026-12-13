ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "team_id" integer REFERENCES "teams"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "tasks_team_id_idx" ON "tasks" ("team_id");

CREATE TABLE IF NOT EXISTS "task_mentions" (
  "id" serial PRIMARY KEY NOT NULL,
  "task_id" integer NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "task_mentions_task_user_idx" ON "task_mentions" ("task_id", "user_id");
CREATE INDEX IF NOT EXISTS "task_mentions_user_id_idx" ON "task_mentions" ("user_id");
