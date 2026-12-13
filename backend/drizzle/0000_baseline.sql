-- Baseline migration (squashed).
-- Generated 2026-12-13 from a fresh database migrated through
-- 0001_drop_role_is_system (pg_dump --schema-only), boilerplate stripped.
-- All pre-deployment migrations were squashed into this single file; existing
-- databases created from the old history must be recreated from this baseline.

--
-- PostgreSQL database dump
--




--
-- Name: notify_auth_session_revocation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_auth_session_revocation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('workspace_realtime_revocation', 'session:' || OLD.id::text);
  RETURN NULL;
END;
$$;


--
-- Name: notify_workspace_realtime_revocation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_workspace_realtime_revocation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: revoke_changed_account_sessions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_changed_account_sessions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM auth_sessions WHERE user_id = NEW.id;
  RETURN NULL;
END;
$$;


--
-- Name: revoke_realtime_changed_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_realtime_changed_role() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO realtime_user_versions (user_id)
    SELECT DISTINCT user_id FROM workspace_members WHERE role_id = OLD.id ORDER BY user_id
  ON CONFLICT (user_id) DO UPDATE
    SET version = realtime_user_versions.version + 1;
  RETURN NULL;
END;
$$;




--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id uuid NOT NULL,
    user_id integer NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: board_lists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.board_lists (
    id integer NOT NULL,
    board_id integer NOT NULL,
    title character varying(255) NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    accent character varying(100) DEFAULT 'bg-gray-400'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: board_lists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.board_lists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: board_lists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.board_lists_id_seq OWNED BY public.board_lists.id;


--
-- Name: board_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.board_members (
    id integer NOT NULL,
    board_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(50) DEFAULT 'member'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: board_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.board_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: board_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.board_members_id_seq OWNED BY public.board_members.id;


--
-- Name: boards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boards (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    project_id integer,
    title character varying(255) NOT NULL,
    description text,
    bg_gradient character varying(255) DEFAULT 'from-indigo-600 to-purple-600'::character varying,
    is_private boolean DEFAULT false NOT NULL,
    creator_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: boards_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.boards_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: boards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.boards_id_seq OWNED BY public.boards.id;


--
-- Name: channel_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channel_members (
    id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    user_id integer NOT NULL,
    added_by_id integer,
    status character varying(50) DEFAULT 'accepted'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: channel_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.channel_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: channel_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.channel_members_id_seq OWNED BY public.channel_members.id;


--
-- Name: channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channels (
    id character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    creator_id integer,
    workspace_id integer,
    bg_gradient character varying(255) DEFAULT 'from-indigo-600 via-indigo-700 to-purple-800'::character varying,
    is_template boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    team_id integer,
    is_private boolean DEFAULT false NOT NULL
);


--
-- Name: chat_read_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.chat_read_states (
    user_id integer NOT NULL,
    channel_id character varying(255) NOT NULL,
    last_read_at timestamp with time zone NOT NULL
);


--
-- Name: documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents (
    id integer NOT NULL,
    title character varying(255) NOT NULL,
    content text,
    project_id integer,
    author_id integer,
    workspace_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.documents_id_seq OWNED BY public.documents.id;


--
-- Name: files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.files (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    url character varying(1000),
    storage_key character varying(500),
    size integer,
    type character varying(100),
    uploaded_by_id integer,
    project_id integer,
    workspace_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    team_id integer,
    channel_id character varying(255)
);


--
-- Name: files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.files_id_seq OWNED BY public.files.id;


--
-- Name: meeting_attendees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meeting_attendees (
    id integer NOT NULL,
    meeting_id integer NOT NULL,
    user_id integer NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    responded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: meeting_attendees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.meeting_attendees_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: meeting_attendees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.meeting_attendees_id_seq OWNED BY public.meeting_attendees.id;


--
-- Name: meetings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meetings (
    id integer NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    organizer_id integer,
    team_id integer,
    workspace_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: meetings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.meetings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: meetings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.meetings_id_seq OWNED BY public.meetings.id;


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id integer NOT NULL,
    content text NOT NULL,
    sender_id integer,
    receiver_id integer,
    team_id integer,
    channel_id character varying(255),
    parent_id integer,
    is_edited boolean DEFAULT false NOT NULL,
    attachments jsonb,
    reactions jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.messages_id_seq OWNED BY public.messages.id;


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id integer NOT NULL,
    user_id integer,
    workspace_id integer,
    content text NOT NULL,
    type character varying(100) DEFAULT 'system'::character varying NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notifications_id_seq OWNED BY public.notifications.id;


--
-- Name: project_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_members (
    id integer NOT NULL,
    project_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(50) DEFAULT 'member'::character varying,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: project_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.project_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: project_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.project_members_id_seq OWNED BY public.project_members.id;


--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    team_id integer,
    workspace_id integer,
    manager_id integer,
    status character varying(50) DEFAULT 'active'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: projects_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.projects_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.projects_id_seq OWNED BY public.projects.id;


--
-- Name: realtime_user_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.realtime_user_versions (
    user_id integer NOT NULL,
    version bigint DEFAULT 1 NOT NULL
);


--
-- Name: reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reports (
    id integer NOT NULL,
    title character varying(255) NOT NULL,
    data jsonb,
    generated_by_id integer,
    workspace_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.reports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.reports_id_seq OWNED BY public.reports.id;


--
-- Name: settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings (
    id integer NOT NULL,
    user_id integer,
    key character varying(255) NOT NULL,
    value text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.settings_id_seq OWNED BY public.settings.id;


--
-- Name: signup_email_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signup_email_verifications (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    code_hash character varying(255),
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    verification_token_hash character varying(255),
    verification_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: signup_email_verifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.signup_email_verifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: signup_email_verifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.signup_email_verifications_id_seq OWNED BY public.signup_email_verifications.id;


--
-- Name: sprints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sprints (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    project_id integer,
    workspace_id integer,
    start_date timestamp with time zone,
    end_date timestamp with time zone,
    status character varying(50) DEFAULT 'planned'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    goal text,
    sprint_number integer
);


--
-- Name: sprints_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sprints_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sprints_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sprints_id_seq OWNED BY public.sprints.id;


--
-- Name: task_activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_activities (
    id integer NOT NULL,
    task_id integer NOT NULL,
    user_id integer NOT NULL,
    action character varying(100) NOT NULL,
    details jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_activities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_activities_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_activities_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_activities_id_seq OWNED BY public.task_activities.id;


--
-- Name: task_checklist_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_checklist_items (
    id integer NOT NULL,
    checklist_id integer NOT NULL,
    title character varying(500) NOT NULL,
    is_completed boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_checklist_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_checklist_items_id_seq OWNED BY public.task_checklist_items.id;


--
-- Name: task_checklists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_checklists (
    id integer NOT NULL,
    task_id integer NOT NULL,
    title character varying(255) DEFAULT 'Checklist'::character varying NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_checklists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_checklists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_checklists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_checklists_id_seq OWNED BY public.task_checklists.id;


--
-- Name: task_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_comments (
    id integer NOT NULL,
    task_id integer NOT NULL,
    user_id integer NOT NULL,
    content text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_comments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_comments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_comments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_comments_id_seq OWNED BY public.task_comments.id;


--
-- Name: task_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_mentions (
    id integer NOT NULL,
    task_id integer NOT NULL,
    user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_mentions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_mentions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_mentions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_mentions_id_seq OWNED BY public.task_mentions.id;


--
-- Name: tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks (
    id integer NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    status character varying(50) DEFAULT 'todo'::character varying,
    priority character varying(50) DEFAULT 'medium'::character varying,
    project_id integer,
    sprint_id integer,
    assignee_id integer,
    channel_id character varying(255),
    workspace_id integer,
    estimated_hours real,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    board_id integer,
    board_list_id integer,
    "order" double precision DEFAULT 0 NOT NULL,
    story_points real,
    issue_type character varying(50) DEFAULT 'task'::character varying NOT NULL,
    epic_id integer,
    cover_color character varying(100),
    due_date timestamp with time zone,
    completed_at timestamp with time zone,
    creator_id integer,
    is_common boolean DEFAULT false NOT NULL,
    team_id integer
);


--
-- Name: tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tasks_id_seq OWNED BY public.tasks.id;


--
-- Name: team_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_members (
    id integer NOT NULL,
    team_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(50) DEFAULT 'member'::character varying,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: team_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_members_id_seq OWNED BY public.team_members.id;


--
-- Name: teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.teams (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    workspace_id integer,
    lead_id integer,
    manager_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: teams_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.teams_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: teams_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.teams_id_seq OWNED BY public.teams.id;


--
-- Name: time_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_logs (
    id integer NOT NULL,
    task_id integer,
    user_id integer,
    project_id integer,
    hours real NOT NULL,
    date timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: time_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.time_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: time_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.time_logs_id_seq OWNED BY public.time_logs.id;


--
-- Name: user_avatars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_avatars (
    user_id integer NOT NULL,
    content_type character varying(50) NOT NULL,
    data text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    password character varying(255) NOT NULL,
    avatar text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    role character varying(100) DEFAULT 'Member'::character varying,
    department character varying(100),
    status character varying(100) DEFAULT 'Active'::character varying,
    bio text,
    language character varying(100),
    timezone character varying(100),
    email_notifications boolean DEFAULT true NOT NULL,
    push_notifications boolean DEFAULT true NOT NULL,
    in_app_notifications boolean DEFAULT true NOT NULL,
    reset_password_token character varying(255),
    reset_password_expires timestamp with time zone,
    presence character varying(50) DEFAULT 'offline'::character varying,
    last_active_at timestamp with time zone,
    password_changed_at timestamp with time zone,
    email_verified_at timestamp with time zone,
    email_verification_token character varying(255),
    email_verification_expires timestamp with time zone,
    pending_email character varying(255),
    failed_login_count integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: workspace_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_invites (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    email character varying(255) NOT NULL,
    token character varying(255) NOT NULL,
    role_id integer,
    custom_role_label character varying(100),
    invited_by_id integer,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: workspace_invites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_invites_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_invites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_invites_id_seq OWNED BY public.workspace_invites.id;


--
-- Name: workspace_join_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_join_requests (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    email character varying(255) NOT NULL,
    name character varying(255),
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    decided_by_id integer,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    message character varying(500)
);


--
-- Name: workspace_join_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_join_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_join_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_join_requests_id_seq OWNED BY public.workspace_join_requests.id;


--
-- Name: workspace_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_members (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    user_id integer NOT NULL,
    role_id integer,
    custom_role_label character varying(100),
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    username character varying(64)
);


--
-- Name: workspace_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_members_id_seq OWNED BY public.workspace_members.id;


--
-- Name: workspace_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_roles (
    id integer NOT NULL,
    workspace_id integer,
    name character varying(100) NOT NULL,
    description text,
    permissions jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: workspace_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_roles_id_seq OWNED BY public.workspace_roles.id;


--
-- Name: workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspaces (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    slug character varying(255) NOT NULL,
    description text,
    logo text,
    owner_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    logo_file_id integer
);


--
-- Name: workspaces_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspaces_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspaces_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspaces_id_seq OWNED BY public.workspaces.id;


--
-- Name: board_lists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_lists ALTER COLUMN id SET DEFAULT nextval('public.board_lists_id_seq'::regclass);


--
-- Name: board_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_members ALTER COLUMN id SET DEFAULT nextval('public.board_members_id_seq'::regclass);


--
-- Name: boards id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boards ALTER COLUMN id SET DEFAULT nextval('public.boards_id_seq'::regclass);


--
-- Name: channel_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members ALTER COLUMN id SET DEFAULT nextval('public.channel_members_id_seq'::regclass);


--
-- Name: documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents ALTER COLUMN id SET DEFAULT nextval('public.documents_id_seq'::regclass);


--
-- Name: files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files ALTER COLUMN id SET DEFAULT nextval('public.files_id_seq'::regclass);


--
-- Name: meeting_attendees id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meeting_attendees ALTER COLUMN id SET DEFAULT nextval('public.meeting_attendees_id_seq'::regclass);


--
-- Name: meetings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meetings ALTER COLUMN id SET DEFAULT nextval('public.meetings_id_seq'::regclass);


--
-- Name: messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages ALTER COLUMN id SET DEFAULT nextval('public.messages_id_seq'::regclass);


--
-- Name: notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications ALTER COLUMN id SET DEFAULT nextval('public.notifications_id_seq'::regclass);


--
-- Name: project_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members ALTER COLUMN id SET DEFAULT nextval('public.project_members_id_seq'::regclass);


--
-- Name: projects id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects ALTER COLUMN id SET DEFAULT nextval('public.projects_id_seq'::regclass);


--
-- Name: reports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports ALTER COLUMN id SET DEFAULT nextval('public.reports_id_seq'::regclass);


--
-- Name: settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings ALTER COLUMN id SET DEFAULT nextval('public.settings_id_seq'::regclass);


--
-- Name: signup_email_verifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_email_verifications ALTER COLUMN id SET DEFAULT nextval('public.signup_email_verifications_id_seq'::regclass);


--
-- Name: sprints id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sprints ALTER COLUMN id SET DEFAULT nextval('public.sprints_id_seq'::regclass);


--
-- Name: task_activities id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_activities ALTER COLUMN id SET DEFAULT nextval('public.task_activities_id_seq'::regclass);


--
-- Name: task_checklist_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.task_checklist_items_id_seq'::regclass);


--
-- Name: task_checklists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklists ALTER COLUMN id SET DEFAULT nextval('public.task_checklists_id_seq'::regclass);


--
-- Name: task_comments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments ALTER COLUMN id SET DEFAULT nextval('public.task_comments_id_seq'::regclass);


--
-- Name: task_mentions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_mentions ALTER COLUMN id SET DEFAULT nextval('public.task_mentions_id_seq'::regclass);


--
-- Name: tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks ALTER COLUMN id SET DEFAULT nextval('public.tasks_id_seq'::regclass);


--
-- Name: team_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members ALTER COLUMN id SET DEFAULT nextval('public.team_members_id_seq'::regclass);


--
-- Name: teams id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teams ALTER COLUMN id SET DEFAULT nextval('public.teams_id_seq'::regclass);


--
-- Name: time_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_logs ALTER COLUMN id SET DEFAULT nextval('public.time_logs_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: workspace_invites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites ALTER COLUMN id SET DEFAULT nextval('public.workspace_invites_id_seq'::regclass);


--
-- Name: workspace_join_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN id SET DEFAULT nextval('public.workspace_join_requests_id_seq'::regclass);


--
-- Name: workspace_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members ALTER COLUMN id SET DEFAULT nextval('public.workspace_members_id_seq'::regclass);


--
-- Name: workspace_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_roles ALTER COLUMN id SET DEFAULT nextval('public.workspace_roles_id_seq'::regclass);


--
-- Name: workspaces id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces ALTER COLUMN id SET DEFAULT nextval('public.workspaces_id_seq'::regclass);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: board_lists board_lists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_lists
    ADD CONSTRAINT board_lists_pkey PRIMARY KEY (id);


--
-- Name: board_members board_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_members
    ADD CONSTRAINT board_members_pkey PRIMARY KEY (id);


--
-- Name: boards boards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_pkey PRIMARY KEY (id);


--
-- Name: channel_members channel_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_pkey PRIMARY KEY (id);


--
-- Name: channels channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (id);


--
-- Name: chat_read_states chat_read_states_user_id_channel_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_read_states
    ADD CONSTRAINT chat_read_states_user_id_channel_id_pk PRIMARY KEY (user_id, channel_id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: files files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_pkey PRIMARY KEY (id);


--
-- Name: meeting_attendees meeting_attendees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meeting_attendees
    ADD CONSTRAINT meeting_attendees_pkey PRIMARY KEY (id);


--
-- Name: meetings meetings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: project_members project_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_pkey PRIMARY KEY (id);


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: realtime_user_versions realtime_user_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realtime_user_versions
    ADD CONSTRAINT realtime_user_versions_pkey PRIMARY KEY (user_id);


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);


--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (id);


--
-- Name: settings settings_user_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_user_key_unique UNIQUE NULLS NOT DISTINCT (user_id, key);


--
-- Name: signup_email_verifications signup_email_verifications_email_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_email_verifications
    ADD CONSTRAINT signup_email_verifications_email_unique UNIQUE (email);


--
-- Name: signup_email_verifications signup_email_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_email_verifications
    ADD CONSTRAINT signup_email_verifications_pkey PRIMARY KEY (id);


--
-- Name: sprints sprints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sprints
    ADD CONSTRAINT sprints_pkey PRIMARY KEY (id);


--
-- Name: task_activities task_activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_activities
    ADD CONSTRAINT task_activities_pkey PRIMARY KEY (id);


--
-- Name: task_checklist_items task_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklist_items
    ADD CONSTRAINT task_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: task_checklists task_checklists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklists
    ADD CONSTRAINT task_checklists_pkey PRIMARY KEY (id);


--
-- Name: task_comments task_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_pkey PRIMARY KEY (id);


--
-- Name: task_mentions task_mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_mentions
    ADD CONSTRAINT task_mentions_pkey PRIMARY KEY (id);


--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);


--
-- Name: team_members team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (id);


--
-- Name: teams teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (id);


--
-- Name: time_logs time_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_logs
    ADD CONSTRAINT time_logs_pkey PRIMARY KEY (id);


--
-- Name: user_avatars user_avatars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_avatars
    ADD CONSTRAINT user_avatars_pkey PRIMARY KEY (user_id);


--
-- Name: users users_email_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_unique UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: workspace_invites workspace_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_pkey PRIMARY KEY (id);


--
-- Name: workspace_invites workspace_invites_token_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_token_unique UNIQUE (token);


--
-- Name: workspace_join_requests workspace_join_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_pkey PRIMARY KEY (id);


--
-- Name: workspace_members workspace_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (id);


--
-- Name: workspace_roles workspace_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_roles
    ADD CONSTRAINT workspace_roles_pkey PRIMARY KEY (id);


--
-- Name: workspaces workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);


--
-- Name: workspaces workspaces_slug_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_slug_unique UNIQUE (slug);


--
-- Name: auth_sessions_user_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_expires_idx ON public.auth_sessions USING btree (user_id, expires_at);


--
-- Name: board_lists_board_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX board_lists_board_id_idx ON public.board_lists USING btree (board_id);


--
-- Name: board_members_board_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX board_members_board_user_idx ON public.board_members USING btree (board_id, user_id);


--
-- Name: board_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX board_members_user_id_idx ON public.board_members USING btree (user_id);


--
-- Name: boards_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boards_project_id_idx ON public.boards USING btree (project_id);


--
-- Name: boards_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boards_workspace_id_idx ON public.boards USING btree (workspace_id);


--
-- Name: channel_members_channel_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX channel_members_channel_user_idx ON public.channel_members USING btree (channel_id, user_id);


--
-- Name: channel_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX channel_members_user_id_idx ON public.channel_members USING btree (user_id);


--
-- Name: channels_team_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX channels_team_id_idx ON public.channels USING btree (team_id);


--
-- Name: channels_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX channels_workspace_id_idx ON public.channels USING btree (workspace_id);


--
-- Name: documents_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_project_id_idx ON public.documents USING btree (project_id);


--
-- Name: documents_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_workspace_id_idx ON public.documents USING btree (workspace_id);


--
-- Name: documents_workspace_page_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_workspace_page_idx ON public.documents USING btree (workspace_id, updated_at DESC, id DESC);


--
-- Name: documents_workspace_project_page_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_workspace_project_page_idx ON public.documents USING btree (workspace_id, project_id, updated_at DESC, id DESC);


--
-- Name: files_channel_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_channel_id_idx ON public.files USING btree (channel_id);


--
-- Name: files_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_project_id_idx ON public.files USING btree (project_id);


--
-- Name: files_uploaded_by_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_uploaded_by_id_idx ON public.files USING btree (uploaded_by_id);


--
-- Name: files_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_workspace_id_idx ON public.files USING btree (workspace_id);


--
-- Name: files_workspace_page_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_workspace_page_idx ON public.files USING btree (workspace_id, created_at DESC, id DESC) WHERE (channel_id IS NULL);


--
-- Name: files_workspace_project_page_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX files_workspace_project_page_idx ON public.files USING btree (workspace_id, project_id, created_at DESC, id DESC) WHERE (channel_id IS NULL);


--
-- Name: meeting_attendees_meeting_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX meeting_attendees_meeting_user_idx ON public.meeting_attendees USING btree (meeting_id, user_id);


--
-- Name: meeting_attendees_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX meeting_attendees_user_id_idx ON public.meeting_attendees USING btree (user_id);


--
-- Name: meetings_organizer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX meetings_organizer_id_idx ON public.meetings USING btree (organizer_id);


--
-- Name: meetings_start_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX meetings_start_time_idx ON public.meetings USING btree (start_time);


--
-- Name: meetings_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX meetings_workspace_id_idx ON public.meetings USING btree (workspace_id);


--
-- Name: messages_channel_created_at_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_channel_created_at_id_idx ON public.messages USING btree (channel_id, created_at DESC, id DESC);


--
-- Name: messages_channel_id_message_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_channel_id_message_id_idx ON public.messages USING btree (channel_id, id DESC);


--
-- Name: messages_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_parent_id_idx ON public.messages USING btree (parent_id);


--
-- Name: messages_receiver_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_receiver_id_idx ON public.messages USING btree (receiver_id);


--
-- Name: messages_sender_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_sender_id_idx ON public.messages USING btree (sender_id);


--
-- Name: notifications_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_user_id_idx ON public.notifications USING btree (user_id);


--
-- Name: notifications_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_workspace_id_idx ON public.notifications USING btree (workspace_id);


--
-- Name: project_members_project_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX project_members_project_user_idx ON public.project_members USING btree (project_id, user_id);


--
-- Name: project_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX project_members_user_id_idx ON public.project_members USING btree (user_id);


--
-- Name: projects_manager_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_manager_id_idx ON public.projects USING btree (manager_id);


--
-- Name: projects_team_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_team_id_idx ON public.projects USING btree (team_id);


--
-- Name: projects_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_workspace_id_idx ON public.projects USING btree (workspace_id);


--
-- Name: reports_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reports_workspace_id_idx ON public.reports USING btree (workspace_id);


--
-- Name: settings_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX settings_user_id_idx ON public.settings USING btree (user_id);


--
-- Name: signup_verifications_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signup_verifications_token_idx ON public.signup_email_verifications USING btree (verification_token_hash) WHERE (verification_token_hash IS NOT NULL);


--
-- Name: sprints_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sprints_project_id_idx ON public.sprints USING btree (project_id);


--
-- Name: sprints_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sprints_workspace_id_idx ON public.sprints USING btree (workspace_id);


--
-- Name: task_activities_task_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_activities_task_id_idx ON public.task_activities USING btree (task_id);


--
-- Name: task_checklist_items_checklist_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_checklist_items_checklist_id_idx ON public.task_checklist_items USING btree (checklist_id);


--
-- Name: task_checklists_task_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_checklists_task_id_idx ON public.task_checklists USING btree (task_id);


--
-- Name: task_comments_task_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_comments_task_id_idx ON public.task_comments USING btree (task_id);


--
-- Name: task_comments_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_comments_user_id_idx ON public.task_comments USING btree (user_id);


--
-- Name: task_mentions_task_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX task_mentions_task_user_idx ON public.task_mentions USING btree (task_id, user_id);


--
-- Name: task_mentions_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_mentions_user_id_idx ON public.task_mentions USING btree (user_id);


--
-- Name: tasks_assignee_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_assignee_id_idx ON public.tasks USING btree (assignee_id);


--
-- Name: tasks_board_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_board_id_idx ON public.tasks USING btree (board_id);


--
-- Name: tasks_board_list_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_board_list_id_idx ON public.tasks USING btree (board_id, board_list_id);


--
-- Name: tasks_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_project_id_idx ON public.tasks USING btree (project_id);


--
-- Name: tasks_sprint_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_sprint_id_idx ON public.tasks USING btree (sprint_id);


--
-- Name: tasks_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_status_idx ON public.tasks USING btree (status);


--
-- Name: tasks_team_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_team_id_idx ON public.tasks USING btree (team_id);


--
-- Name: tasks_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_workspace_id_idx ON public.tasks USING btree (workspace_id);


--
-- Name: team_members_team_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX team_members_team_user_idx ON public.team_members USING btree (team_id, user_id);


--
-- Name: team_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX team_members_user_id_idx ON public.team_members USING btree (user_id);


--
-- Name: teams_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX teams_workspace_id_idx ON public.teams USING btree (workspace_id);


--
-- Name: time_logs_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX time_logs_project_id_idx ON public.time_logs USING btree (project_id);


--
-- Name: time_logs_task_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX time_logs_task_id_idx ON public.time_logs USING btree (task_id);


--
-- Name: time_logs_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX time_logs_user_id_idx ON public.time_logs USING btree (user_id);


--
-- Name: users_email_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_email_lower_idx ON public.users USING btree (lower((email)::text));


--
-- Name: users_reset_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_reset_token_idx ON public.users USING btree (reset_password_token) WHERE (reset_password_token IS NOT NULL);


--
-- Name: users_verification_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_verification_token_idx ON public.users USING btree (email_verification_token) WHERE (email_verification_token IS NOT NULL);


--
-- Name: workspace_invites_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_invites_email_idx ON public.workspace_invites USING btree (email);


--
-- Name: workspace_invites_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_invites_workspace_id_idx ON public.workspace_invites USING btree (workspace_id);


--
-- Name: workspace_join_requests_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_join_requests_email_idx ON public.workspace_join_requests USING btree (email);


--
-- Name: workspace_join_requests_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workspace_join_requests_pending_idx ON public.workspace_join_requests USING btree (workspace_id, email) WHERE ((status)::text = 'pending'::text);


--
-- Name: workspace_join_requests_workspace_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_join_requests_workspace_idx ON public.workspace_join_requests USING btree (workspace_id, status);


--
-- Name: workspace_members_role_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_members_role_id_idx ON public.workspace_members USING btree (role_id);


--
-- Name: workspace_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_members_user_id_idx ON public.workspace_members USING btree (user_id);


--
-- Name: workspace_members_ws_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workspace_members_ws_user_idx ON public.workspace_members USING btree (workspace_id, user_id);


--
-- Name: workspace_members_ws_username_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workspace_members_ws_username_idx ON public.workspace_members USING btree (workspace_id, lower((username)::text)) WHERE (username IS NOT NULL);


--
-- Name: workspace_roles_workspace_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_roles_workspace_id_idx ON public.workspace_roles USING btree (workspace_id);


--
-- Name: workspaces_owner_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspaces_owner_id_idx ON public.workspaces USING btree (owner_id);


--
-- Name: auth_sessions auth_sessions_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER auth_sessions_realtime_delete AFTER DELETE ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.notify_auth_session_revocation();


--
-- Name: channel_members channel_members_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER channel_members_realtime_delete AFTER DELETE ON public.channel_members FOR EACH ROW EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: channel_members channel_members_realtime_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER channel_members_realtime_update AFTER UPDATE ON public.channel_members FOR EACH ROW WHEN ((((old.status)::text = 'accepted'::text) AND ((new.status)::text <> 'accepted'::text))) EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: meeting_attendees meeting_attendees_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER meeting_attendees_realtime_delete AFTER DELETE ON public.meeting_attendees FOR EACH ROW EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: project_members project_members_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER project_members_realtime_delete AFTER DELETE ON public.project_members FOR EACH ROW EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: project_members project_members_realtime_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER project_members_realtime_update AFTER UPDATE ON public.project_members FOR EACH ROW WHEN (((old.role)::text IS DISTINCT FROM (new.role)::text)) EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: users users_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER users_realtime_delete AFTER DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION public.notify_workspace_realtime_revocation('id');


--
-- Name: users users_realtime_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER users_realtime_update AFTER UPDATE ON public.users FOR EACH ROW WHEN (((old.password_changed_at IS DISTINCT FROM new.password_changed_at) OR ((old.status)::text IS DISTINCT FROM (new.status)::text) OR ((old.role)::text IS DISTINCT FROM (new.role)::text))) EXECUTE FUNCTION public.notify_workspace_realtime_revocation('id');


--
-- Name: users users_revoke_auth_sessions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER users_revoke_auth_sessions AFTER UPDATE ON public.users FOR EACH ROW WHEN (((old.password_changed_at IS DISTINCT FROM new.password_changed_at) OR ((old.password)::text IS DISTINCT FROM (new.password)::text) OR ((old.status)::text IS DISTINCT FROM (new.status)::text))) EXECUTE FUNCTION public.revoke_changed_account_sessions();


--
-- Name: workspace_members workspace_members_realtime_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER workspace_members_realtime_delete AFTER DELETE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: workspace_members workspace_members_realtime_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER workspace_members_realtime_update AFTER UPDATE ON public.workspace_members FOR EACH ROW WHEN (((old.role_id IS DISTINCT FROM new.role_id) OR (((old.status)::text = 'active'::text) AND ((new.status)::text <> 'active'::text)))) EXECUTE FUNCTION public.notify_workspace_realtime_revocation('user_id');


--
-- Name: workspace_roles workspace_roles_realtime_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER workspace_roles_realtime_change AFTER UPDATE ON public.workspace_roles FOR EACH ROW WHEN ((old.permissions IS DISTINCT FROM new.permissions)) EXECUTE FUNCTION public.revoke_realtime_changed_role();


--
-- Name: workspaces workspaces_realtime_owner_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER workspaces_realtime_owner_change AFTER UPDATE ON public.workspaces FOR EACH ROW WHEN (((old.owner_id IS DISTINCT FROM new.owner_id) AND (old.owner_id IS NOT NULL))) EXECUTE FUNCTION public.notify_workspace_realtime_revocation('owner_id');


--
-- Name: auth_sessions auth_sessions_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: board_lists board_lists_board_id_boards_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_lists
    ADD CONSTRAINT board_lists_board_id_boards_id_fk FOREIGN KEY (board_id) REFERENCES public.boards(id) ON DELETE CASCADE;


--
-- Name: board_members board_members_board_id_boards_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_members
    ADD CONSTRAINT board_members_board_id_boards_id_fk FOREIGN KEY (board_id) REFERENCES public.boards(id) ON DELETE CASCADE;


--
-- Name: board_members board_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.board_members
    ADD CONSTRAINT board_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: boards boards_creator_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_creator_id_users_id_fk FOREIGN KEY (creator_id) REFERENCES public.users(id);


--
-- Name: boards boards_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: boards boards_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: channel_members channel_members_added_by_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_added_by_id_users_id_fk FOREIGN KEY (added_by_id) REFERENCES public.users(id);


--
-- Name: channel_members channel_members_channel_id_channels_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_channel_id_channels_id_fk FOREIGN KEY (channel_id) REFERENCES public.channels(id);


--
-- Name: channel_members channel_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: channels channels_creator_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_creator_id_users_id_fk FOREIGN KEY (creator_id) REFERENCES public.users(id);


--
-- Name: channels channels_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: channels channels_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: chat_read_states chat_read_states_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_read_states
    ADD CONSTRAINT chat_read_states_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: documents documents_author_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_author_id_users_id_fk FOREIGN KEY (author_id) REFERENCES public.users(id);


--
-- Name: documents documents_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: documents documents_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: files files_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: files files_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: files files_uploaded_by_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_uploaded_by_id_users_id_fk FOREIGN KEY (uploaded_by_id) REFERENCES public.users(id);


--
-- Name: files files_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: meeting_attendees meeting_attendees_meeting_id_meetings_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meeting_attendees
    ADD CONSTRAINT meeting_attendees_meeting_id_meetings_id_fk FOREIGN KEY (meeting_id) REFERENCES public.meetings(id) ON DELETE CASCADE;


--
-- Name: meeting_attendees meeting_attendees_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meeting_attendees
    ADD CONSTRAINT meeting_attendees_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: meetings meetings_organizer_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_organizer_id_users_id_fk FOREIGN KEY (organizer_id) REFERENCES public.users(id);


--
-- Name: meetings meetings_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: meetings meetings_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: messages messages_receiver_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_receiver_id_users_id_fk FOREIGN KEY (receiver_id) REFERENCES public.users(id);


--
-- Name: messages messages_sender_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_users_id_fk FOREIGN KEY (sender_id) REFERENCES public.users(id);


--
-- Name: messages messages_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: notifications notifications_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: notifications notifications_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: project_members project_members_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: project_members project_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: projects projects_manager_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_manager_id_users_id_fk FOREIGN KEY (manager_id) REFERENCES public.users(id);


--
-- Name: projects projects_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: projects projects_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: realtime_user_versions realtime_user_versions_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.realtime_user_versions
    ADD CONSTRAINT realtime_user_versions_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: reports reports_generated_by_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_generated_by_id_users_id_fk FOREIGN KEY (generated_by_id) REFERENCES public.users(id);


--
-- Name: reports reports_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: settings settings_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: sprints sprints_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sprints
    ADD CONSTRAINT sprints_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: sprints sprints_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sprints
    ADD CONSTRAINT sprints_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: task_activities task_activities_task_id_tasks_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_activities
    ADD CONSTRAINT task_activities_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_activities task_activities_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_activities
    ADD CONSTRAINT task_activities_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: task_checklist_items task_checklist_items_checklist_id_task_checklists_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklist_items
    ADD CONSTRAINT task_checklist_items_checklist_id_task_checklists_id_fk FOREIGN KEY (checklist_id) REFERENCES public.task_checklists(id) ON DELETE CASCADE;


--
-- Name: task_checklists task_checklists_task_id_tasks_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_checklists
    ADD CONSTRAINT task_checklists_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_comments task_comments_task_id_tasks_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_comments task_comments_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_comments
    ADD CONSTRAINT task_comments_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: task_mentions task_mentions_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_mentions
    ADD CONSTRAINT task_mentions_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;


--
-- Name: task_mentions task_mentions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_mentions
    ADD CONSTRAINT task_mentions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tasks tasks_assignee_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_assignee_id_users_id_fk FOREIGN KEY (assignee_id) REFERENCES public.users(id);


--
-- Name: tasks tasks_board_id_boards_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_board_id_boards_id_fk FOREIGN KEY (board_id) REFERENCES public.boards(id);


--
-- Name: tasks tasks_board_list_id_board_lists_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_board_list_id_board_lists_id_fk FOREIGN KEY (board_list_id) REFERENCES public.board_lists(id);


--
-- Name: tasks tasks_channel_id_channels_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_channel_id_channels_id_fk FOREIGN KEY (channel_id) REFERENCES public.channels(id);


--
-- Name: tasks tasks_creator_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_creator_id_users_id_fk FOREIGN KEY (creator_id) REFERENCES public.users(id);


--
-- Name: tasks tasks_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: tasks tasks_sprint_id_sprints_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_sprint_id_sprints_id_fk FOREIGN KEY (sprint_id) REFERENCES public.sprints(id);


--
-- Name: tasks tasks_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE SET NULL;


--
-- Name: tasks tasks_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: team_members team_members_team_id_teams_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_team_id_teams_id_fk FOREIGN KEY (team_id) REFERENCES public.teams(id);


--
-- Name: team_members team_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: teams teams_lead_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_lead_id_users_id_fk FOREIGN KEY (lead_id) REFERENCES public.users(id);


--
-- Name: teams teams_manager_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_manager_id_users_id_fk FOREIGN KEY (manager_id) REFERENCES public.users(id);


--
-- Name: teams teams_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teams
    ADD CONSTRAINT teams_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: time_logs time_logs_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_logs
    ADD CONSTRAINT time_logs_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id);


--
-- Name: time_logs time_logs_task_id_tasks_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_logs
    ADD CONSTRAINT time_logs_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id);


--
-- Name: time_logs time_logs_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_logs
    ADD CONSTRAINT time_logs_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: user_avatars user_avatars_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_avatars
    ADD CONSTRAINT user_avatars_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: workspace_invites workspace_invites_invited_by_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_invited_by_id_users_id_fk FOREIGN KEY (invited_by_id) REFERENCES public.users(id);


--
-- Name: workspace_invites workspace_invites_role_id_workspace_roles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_role_id_workspace_roles_id_fk FOREIGN KEY (role_id) REFERENCES public.workspace_roles(id);


--
-- Name: workspace_invites workspace_invites_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_join_requests workspace_join_requests_decided_by_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_decided_by_id_users_id_fk FOREIGN KEY (decided_by_id) REFERENCES public.users(id);


--
-- Name: workspace_join_requests workspace_join_requests_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_members workspace_members_role_id_workspace_roles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_role_id_workspace_roles_id_fk FOREIGN KEY (role_id) REFERENCES public.workspace_roles(id);


--
-- Name: workspace_members workspace_members_user_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: workspace_members workspace_members_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_roles workspace_roles_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_roles
    ADD CONSTRAINT workspace_roles_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspaces workspaces_logo_file_id_files_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_logo_file_id_files_id_fk FOREIGN KEY (logo_file_id) REFERENCES public.files(id) ON DELETE SET NULL;


--
-- Name: workspaces workspaces_owner_id_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_owner_id_users_id_fk FOREIGN KEY (owner_id) REFERENCES public.users(id);


--
-- PostgreSQL database dump complete
--


