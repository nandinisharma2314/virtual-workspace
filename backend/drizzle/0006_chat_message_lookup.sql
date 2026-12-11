DROP INDEX "messages_channel_id_idx";--> statement-breakpoint
CREATE INDEX "messages_channel_created_at_id_idx" ON "messages" USING btree ("channel_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "messages_channel_id_message_id_idx" ON "messages" USING btree ("channel_id","id" DESC NULLS FIRST);