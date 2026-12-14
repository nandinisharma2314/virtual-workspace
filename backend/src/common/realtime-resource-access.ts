export type ResourceChange = {
  workspaceId: number;
  id: number;
  action: 'created' | 'updated' | 'deleted';
} & (
  | {
      kind: 'task';
      previousAssigneeId?: number | null;
      deletedCreatorId?: number | null;
      deletedAssigneeId?: number | null;
    }
  | {
      kind: 'meeting';
      deletedOrganizerId?: number | null;
    }
  | {
      kind: 'board';
      becamePrivate?: boolean;
      deletedWasPublic?: boolean;
      deletedCreatorId?: number | null;
      deletedMembers?: number[];
      deletedMembersOnly?: boolean;
    }
);

// Resolve workspace membership, resource visibility, and session validity in one snapshot.
export const RESOURCE_RECIPIENTS_SQL = `
with audience as (
  select job, session.id as session_id, session.user_id,
    coalesce(version.version, 0)::text as version,
    workspace.owner_id = session.user_id as owner,
    coalesce(role.permissions, '[]'::jsonb) as permissions,
    change
  from jsonb_to_recordset($1::jsonb) as request(job integer, sessions uuid[], change jsonb)
  join auth_sessions session on session.id = any(request.sessions)
  join users account on account.id = session.user_id
  join workspaces workspace on workspace.id = (change->>'workspaceId')::int
  left join realtime_user_versions version on version.user_id = session.user_id
  left join workspace_members member on member.workspace_id = workspace.id
    and member.user_id = session.user_id
  left join workspace_roles role on role.id = member.role_id and role.workspace_id = workspace.id
  where session.expires_at > clock_timestamp()
    and lower(coalesce(nullif(account.status, ''), 'active')) = 'active'
    and (workspace.owner_id = session.user_id or member.status = 'active')
),
visibility as (
  select job, session_id, version, change, user_id,
    case
      when change->>'kind' = 'task' and task.id is not null then
        owner or permissions ? 'tasks:read_all'
          or user_id in (task.creator_id, task.assignee_id)
      when change->>'kind' = 'task' and change->>'action' = 'deleted' then
        owner or permissions ? 'tasks:read_all'
          or user_id in ((change->>'deletedCreatorId')::int, (change->>'deletedAssigneeId')::int)
      when change->>'kind' = 'meeting' then
        owner or permissions ? 'workspace:manage' or meeting.organizer_id = user_id
          or exists (select 1 from meeting_attendees attendee
            where attendee.meeting_id = meeting.id and attendee.user_id = audience.user_id)
          or (change->>'deletedOrganizerId')::int = user_id
      when board.id is not null then
        owner or permissions ? 'boards:read_all'
          or not board.is_private or board.creator_id = user_id
          or exists (select 1 from board_members bm where bm.board_id = board.id and bm.user_id = audience.user_id)
      when change->>'kind' = 'board' and (change->>'deletedMembersOnly')::boolean then
        (change->'deletedMembers') @> to_jsonb(array[user_id])
      when change->>'kind' = 'board' and change->>'action' = 'deleted' then
        owner or permissions ? 'boards:read_all'
          or (change->>'deletedWasPublic')::boolean
          or user_id = (change->>'deletedCreatorId')::int
          or (change->'deletedMembers') @> to_jsonb(array[user_id])
      else false
    end as visible
  from audience
  left join tasks task on change->>'kind' = 'task'
    and task.id = (change->>'id')::int and task.workspace_id = (change->>'workspaceId')::int
  left join meetings meeting on change->>'kind' = 'meeting'
    and meeting.id = (change->>'id')::int and meeting.workspace_id = (change->>'workspaceId')::int
  left join boards board on change->>'kind' = 'board'
    and board.id = (change->>'id')::int and board.workspace_id = (change->>'workspaceId')::int
)
select job, session_id, version, coalesce(visible, false) as visible
from visibility
where visible
  or (change->>'kind' = 'task' and user_id = (change->>'previousAssigneeId')::int)
  or (change->>'kind' = 'board' and (change->>'becamePrivate')::boolean)
`;
