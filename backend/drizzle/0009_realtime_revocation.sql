-- Notifications are delivered only after the access change commits.
CREATE FUNCTION notify_workspace_realtime_revocation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_realtime_revocation', (to_jsonb(OLD)->>TG_ARGV[0]));
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_realtime_delete AFTER DELETE ON users
FOR EACH ROW EXECUTE FUNCTION notify_workspace_realtime_revocation('id');
--> statement-breakpoint
CREATE TRIGGER users_realtime_update AFTER UPDATE ON users
FOR EACH ROW WHEN (
  OLD.password_changed_at IS DISTINCT FROM NEW.password_changed_at OR
  OLD.status IS DISTINCT FROM NEW.status OR OLD.role IS DISTINCT FROM NEW.role
) EXECUTE FUNCTION notify_workspace_realtime_revocation('id');
--> statement-breakpoint
CREATE TRIGGER workspace_members_realtime_delete AFTER DELETE ON workspace_members
FOR EACH ROW EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
--> statement-breakpoint
CREATE TRIGGER workspace_members_realtime_update AFTER UPDATE ON workspace_members
FOR EACH ROW WHEN (
  OLD.role_id IS DISTINCT FROM NEW.role_id OR
  (OLD.status = 'active' AND NEW.status <> 'active')
) EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
--> statement-breakpoint
CREATE TRIGGER channel_members_realtime_delete AFTER DELETE ON channel_members
FOR EACH ROW EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
--> statement-breakpoint
CREATE TRIGGER channel_members_realtime_update AFTER UPDATE ON channel_members
FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.status <> 'accepted')
EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
--> statement-breakpoint
CREATE TRIGGER project_members_realtime_delete AFTER DELETE ON project_members
FOR EACH ROW EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
--> statement-breakpoint
CREATE TRIGGER project_members_realtime_update AFTER UPDATE ON project_members
FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role)
EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
