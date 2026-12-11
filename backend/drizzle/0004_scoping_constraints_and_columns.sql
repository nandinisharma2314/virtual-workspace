-- Data fixes that must run before the new unique constraints. Duplicates keep the oldest row
-- (for channel memberships an accepted row wins over a pending one).
DELETE FROM "workspace_members" a USING "workspace_members" b WHERE a."workspace_id" = b."workspace_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "channel_members" a USING "channel_members" b WHERE a."channel_id" = b."channel_id" AND a."user_id" = b."user_id" AND a."status" <> 'accepted' AND b."status" = 'accepted';--> statement-breakpoint
DELETE FROM "channel_members" a USING "channel_members" b WHERE a."channel_id" = b."channel_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "team_members" a USING "team_members" b WHERE a."team_id" = b."team_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "project_members" a USING "project_members" b WHERE a."project_id" = b."project_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "board_members" a USING "board_members" b WHERE a."board_id" = b."board_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "meeting_attendees" a USING "meeting_attendees" b WHERE a."meeting_id" = b."meeting_id" AND a."user_id" = b."user_id" AND a."id" > b."id";--> statement-breakpoint
DELETE FROM "settings" a USING "settings" b WHERE a."key" = b."key" AND a."user_id" IS NOT DISTINCT FROM b."user_id" AND a."id" > b."id";--> statement-breakpoint
-- One task-status vocabulary: todo | in_progress | review | done.
UPDATE "tasks" SET "status" = 'done' WHERE lower("status") IN ('completed', 'complete', 'closed');--> statement-breakpoint
UPDATE "tasks" SET "status" = 'in_progress' WHERE lower("status") IN ('in-progress', 'inprogress', 'in progress', 'doing');--> statement-breakpoint
UPDATE "tasks" SET "status" = 'review' WHERE lower("status") IN ('in_review', 'in-review', 'inreview', 'in review');--> statement-breakpoint
UPDATE "tasks" SET "status" = 'todo' WHERE "status" IS NULL OR lower("status") IN ('to-do', 'to_do', 'to do', 'backlog', 'planned', 'open');--> statement-breakpoint
UPDATE "tasks" SET "completed_at" = "updated_at" WHERE "status" = 'done' AND "completed_at" IS NULL;--> statement-breakpoint
UPDATE "tasks" SET "priority" = lower("priority") WHERE "priority" <> lower("priority");--> statement-breakpoint
-- Sprints created without a workspace belong to their project's workspace.
UPDATE "sprints" SET "workspace_id" = "projects"."workspace_id" FROM "projects" WHERE "sprints"."project_id" = "projects"."id" AND "sprints"."workspace_id" IS NULL;--> statement-breakpoint
DROP INDEX "board_members_board_id_idx";--> statement-breakpoint
DROP INDEX "channel_members_channel_id_idx";--> statement-breakpoint
DROP INDEX "meeting_attendees_meeting_id_idx";--> statement-breakpoint
DROP INDEX "project_members_project_id_idx";--> statement-breakpoint
DROP INDEX "team_members_team_id_idx";--> statement-breakpoint
DROP INDEX "workspace_members_ws_user_idx";--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "channel_id" varchar(255);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp;--> statement-breakpoint
CREATE UNIQUE INDEX "board_members_board_user_idx" ON "board_members" USING btree ("board_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_members_channel_user_idx" ON "channel_members" USING btree ("channel_id","user_id");--> statement-breakpoint
CREATE INDEX "files_channel_id_idx" ON "files" USING btree ("channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_attendees_meeting_user_idx" ON "meeting_attendees" USING btree ("meeting_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_members_project_user_idx" ON "project_members" USING btree ("project_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_team_user_idx" ON "team_members" USING btree ("team_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_ws_user_idx" ON "workspace_members" USING btree ("workspace_id","user_id");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_user_key_unique" UNIQUE NULLS NOT DISTINCT("user_id","key");