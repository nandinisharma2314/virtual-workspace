CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL CONSTRAINT auth_sessions_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  generation integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX auth_sessions_user_expires_idx ON auth_sessions (user_id, expires_at);
--> statement-breakpoint
CREATE FUNCTION revoke_changed_account_sessions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM auth_sessions WHERE user_id = NEW.id;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_revoke_auth_sessions AFTER UPDATE ON users
FOR EACH ROW WHEN (
  OLD.password_changed_at IS DISTINCT FROM NEW.password_changed_at OR
  OLD.password IS DISTINCT FROM NEW.password OR
  OLD.status IS DISTINCT FROM NEW.status
) EXECUTE FUNCTION revoke_changed_account_sessions();
--> statement-breakpoint
CREATE FUNCTION notify_auth_session_revocation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_realtime_revocation', 'session:' || OLD.id::text);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER auth_sessions_realtime_delete AFTER DELETE ON auth_sessions
FOR EACH ROW EXECUTE FUNCTION notify_auth_session_revocation();
