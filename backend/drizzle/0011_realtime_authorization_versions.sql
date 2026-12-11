CREATE TABLE realtime_user_versions (
  user_id integer PRIMARY KEY CONSTRAINT realtime_user_versions_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION notify_workspace_realtime_revocation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  affected_user integer := (to_jsonb(OLD)->>TG_ARGV[0])::integer;
BEGIN
  IF TG_TABLE_NAME <> 'users' OR TG_OP <> 'DELETE' THEN
    INSERT INTO realtime_user_versions (user_id)
      SELECT id FROM users WHERE id = affected_user
    ON CONFLICT (user_id) DO UPDATE
      SET version = realtime_user_versions.version + 1;
  END IF;
  PERFORM pg_notify('workspace_realtime_revocation', affected_user::text);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION revoke_realtime_changed_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO realtime_user_versions (user_id)
    SELECT DISTINCT user_id FROM workspace_members WHERE role_id = OLD.id ORDER BY user_id
  ON CONFLICT (user_id) DO UPDATE
    SET version = realtime_user_versions.version + 1;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER workspace_roles_realtime_change AFTER UPDATE ON workspace_roles
FOR EACH ROW WHEN (OLD.permissions IS DISTINCT FROM NEW.permissions)
EXECUTE FUNCTION revoke_realtime_changed_role();
--> statement-breakpoint
CREATE TRIGGER workspaces_realtime_owner_change AFTER UPDATE ON workspaces
FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id AND OLD.owner_id IS NOT NULL)
EXECUTE FUNCTION notify_workspace_realtime_revocation('owner_id');
--> statement-breakpoint
CREATE TRIGGER meeting_attendees_realtime_delete AFTER DELETE ON meeting_attendees
FOR EACH ROW EXECUTE FUNCTION notify_workspace_realtime_revocation('user_id');
