ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "is_common" boolean DEFAULT false NOT NULL;
