import { sql } from 'drizzle-orm';
import {
  pgTable,
  serial,
  varchar,
  timestamp,
  integer,
  text,
  boolean,
  jsonb,
  real,
  doublePrecision,
  index,
  uniqueIndex,
  unique,
  primaryKey,
  uuid,
  bigint,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    password: varchar('password', { length: 255 }).notNull(),
    role: varchar('role', { length: 100 }).default('Member'),
    department: varchar('department', { length: 100 }),
    status: varchar('status', { length: 100 }).default('Active'),
    presence: varchar('presence', { length: 50 }).default('offline'), // 'online' | 'away' | 'dnd' | 'offline'
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
    // URL of the profile photo (`/users/:id/avatar?v=...`); the image itself lives in user_avatars.
    avatar: text('avatar'),
    bio: text('bio'),
    language: varchar('language', { length: 100 }),
    timezone: varchar('timezone', { length: 100 }),
    emailNotifications: boolean('email_notifications').default(true).notNull(),
    pushNotifications: boolean('push_notifications').default(true).notNull(),
    inAppNotifications: boolean('in_app_notifications').default(true).notNull(),
    resetPasswordToken: varchar('reset_password_token', { length: 255 }),
    resetPasswordExpires: timestamp('reset_password_expires', {
      withTimezone: true,
    }),
    // Tokens issued before this moment are rejected (set on password change/reset).
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
    // Email ownership: set once the user follows a verification link (or an invitation link).
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    // One-time link token for verifying the email address, or confirming `pendingEmail`.
    emailVerificationToken: varchar('email_verification_token', {
      length: 255,
    }),
    emailVerificationExpires: timestamp('email_verification_expires', {
      withTimezone: true,
    }),
    // New sign-in email waiting for confirmation from that address.
    pendingEmail: varchar('pending_email', { length: 255 }),
    // Consecutive failed sign-ins; the account is locked until `lockedUntil` after too many.
    failedLoginCount: integer('failed_login_count').default(0).notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('users_email_lower_idx').on(sql`lower(${table.email})`),
    index('users_reset_token_idx')
      .on(table.resetPasswordToken)
      .where(sql`${table.resetPasswordToken} is not null`),
    index('users_verification_token_idx')
      .on(table.emailVerificationToken)
      .where(sql`${table.emailVerificationToken} is not null`),
  ],
);

/** Profile photos, served by `GET /users/:id/avatar` so payloads only carry a short URL. */
export const realtimeUserVersions = pgTable('realtime_user_versions', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  version: bigint('version', { mode: 'bigint' })
    .default(sql`1`)
    .notNull(),
});

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    generation: integer('generation').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('auth_sessions_user_expires_idx').on(table.userId, table.expiresAt),
  ],
);

/**
 * Slack-style pre-signup email proof: a 6-digit code sent *before* an account exists.
 * The code hash is cleared once the code is exchanged for a short-lived verification token
 * (also hashed) that registration consumes exactly once.
 */
export const signupEmailVerifications = pgTable(
  'signup_email_verifications',
  {
    id: serial('id').primaryKey(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    codeHash: varchar('code_hash', { length: 255 }),
    attempts: integer('attempts').default(0).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    verificationTokenHash: varchar('verification_token_hash', {
      length: 255,
    }),
    verificationExpiresAt: timestamp('verification_expires_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('signup_verifications_token_idx')
      .on(table.verificationTokenHash)
      .where(sql`${table.verificationTokenHash} is not null`),
  ],
);

export const userAvatars = pgTable('user_avatars', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  contentType: varchar('content_type', { length: 50 }).notNull(),
  // Base64-encoded image bytes.
  data: text('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const workspaces = pgTable(
  'workspaces',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull().unique(),
    description: text('description'),
    logo: text('logo'),
    // Uploaded logo file (served publicly at /workspaces/public/:slug/logo);
    // takes precedence over the free-form `logo` URL/data-URL when set.
    // Plain integer here: the FK to files.id is added by migration 0003 SQL
    // directly, since a references() cycle (files also refs workspaces)
    // degrades Drizzle's insert.returning() type inference across tables.
    logoFileId: integer('logo_file_id'),
    ownerId: integer('owner_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('workspaces_owner_id_idx').on(table.ownerId)],
);

export const workspaceRoles = pgTable(
  'workspace_roles',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    permissions: jsonb('permissions').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('workspace_roles_workspace_id_idx').on(table.workspaceId)],
);

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id)
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    roleId: integer('role_id').references(() => workspaceRoles.id),
    customRoleLabel: varchar('custom_role_label', { length: 100 }),
    // Slack-style per-workspace handle (@name), unique within the workspace.
    username: varchar('username', { length: 64 }),
    status: varchar('status', { length: 50 }).default('active').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('workspace_members_ws_user_idx').on(
      table.workspaceId,
      table.userId,
    ),
    uniqueIndex('workspace_members_ws_username_idx')
      .on(table.workspaceId, sql`lower(${table.username})`)
      .where(sql`${table.username} is not null`),
    index('workspace_members_user_id_idx').on(table.userId),
    index('workspace_members_role_id_idx').on(table.roleId),
  ],
);

export const workspaceInvites = pgTable(
  'workspace_invites',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id)
      .notNull(),
    email: varchar('email', { length: 255 }).notNull(),
    token: varchar('token', { length: 255 }).notNull().unique(),
    roleId: integer('role_id').references(() => workspaceRoles.id),
    customRoleLabel: varchar('custom_role_label', { length: 100 }),
    invitedById: integer('invited_by_id').references(() => users.id),
    status: varchar('status', { length: 50 }).default('pending').notNull(), // 'pending' | 'accepted' | 'revoked' | 'expired'
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('workspace_invites_workspace_id_idx').on(table.workspaceId),
    index('workspace_invites_email_idx').on(table.email),
  ],
);

/**
 * Someone without an invitation asks to join a workspace by its URL (Slack's
 * domain-join request). A workspace admin who can invite members accepts (which
 * sends the usual emailed invitation) or declines.
 */
export const workspaceJoinRequests = pgTable(
  'workspace_join_requests',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id)
      .notNull(),
    email: varchar('email', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }),
    // Optional "why would you like to join?" note shown to the deciding admin.
    message: varchar('message', { length: 500 }),
    status: varchar('status', { length: 50 }).default('pending').notNull(), // 'pending' | 'accepted' | 'declined'
    decidedById: integer('decided_by_id').references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('workspace_join_requests_pending_idx')
      .on(table.workspaceId, table.email)
      .where(sql`${table.status} = 'pending'`),
    index('workspace_join_requests_workspace_idx').on(
      table.workspaceId,
      table.status,
    ),
    index('workspace_join_requests_email_idx').on(table.email),
  ],
);

export const teams = pgTable(
  'teams',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    leadId: integer('lead_id').references(() => users.id),
    managerId: integer('manager_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('teams_workspace_id_idx').on(table.workspaceId)],
);

export const teamMembers = pgTable(
  'team_members',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .references(() => teams.id)
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    role: varchar('role', { length: 50 }).default('member'),
    assignedAt: timestamp('assigned_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('team_members_team_user_idx').on(table.teamId, table.userId),
    index('team_members_user_id_idx').on(table.userId),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    teamId: integer('team_id').references(() => teams.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    managerId: integer('manager_id').references(() => users.id),
    status: varchar('status', { length: 50 }).default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('projects_workspace_id_idx').on(table.workspaceId),
    index('projects_team_id_idx').on(table.teamId),
    index('projects_manager_id_idx').on(table.managerId),
  ],
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: serial('id').primaryKey(),
    projectId: integer('project_id')
      .references(() => projects.id)
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    role: varchar('role', { length: 50 }).default('member'),
    assignedAt: timestamp('assigned_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('project_members_project_user_idx').on(
      table.projectId,
      table.userId,
    ),
    index('project_members_user_id_idx').on(table.userId),
  ],
);

export const boards = pgTable(
  'boards',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id)
      .notNull(),
    projectId: integer('project_id').references(() => projects.id),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    bgGradient: varchar('bg_gradient', { length: 255 }).default(
      'from-indigo-600 to-purple-600',
    ),
    isPrivate: boolean('is_private').default(false).notNull(),
    creatorId: integer('creator_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('boards_workspace_id_idx').on(table.workspaceId),
    index('boards_project_id_idx').on(table.projectId),
  ],
);

export const boardLists = pgTable(
  'board_lists',
  {
    id: serial('id').primaryKey(),
    boardId: integer('board_id')
      .references(() => boards.id, { onDelete: 'cascade' })
      .notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    position: integer('position').default(0).notNull(),
    accent: varchar('accent', { length: 100 }).default('bg-gray-400'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('board_lists_board_id_idx').on(table.boardId)],
);

export const boardMembers = pgTable(
  'board_members',
  {
    id: serial('id').primaryKey(),
    boardId: integer('board_id')
      .references(() => boards.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    role: varchar('role', { length: 50 }).default('member').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('board_members_board_user_idx').on(table.boardId, table.userId),
    index('board_members_user_id_idx').on(table.userId),
  ],
);

export const sprints = pgTable(
  'sprints',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    projectId: integer('project_id').references(() => projects.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    startDate: timestamp('start_date', { withTimezone: true }),
    endDate: timestamp('end_date', { withTimezone: true }),
    status: varchar('status', { length: 50 }).default('planned'),
    goal: text('goal'),
    sprintNumber: integer('sprint_number'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('sprints_workspace_id_idx').on(table.workspaceId),
    index('sprints_project_id_idx').on(table.projectId),
  ],
);

export const channels = pgTable(
  'channels',
  {
    id: varchar('id', { length: 255 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    creatorId: integer('creator_id').references(() => users.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    teamId: integer('team_id').references(() => teams.id),
    isPrivate: boolean('is_private').default(false).notNull(),
    bgGradient: varchar('bg_gradient', { length: 255 }).default(
      'from-indigo-600 via-indigo-700 to-purple-800',
    ),
    isTemplate: boolean('is_template').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('channels_workspace_id_idx').on(table.workspaceId),
    index('channels_team_id_idx').on(table.teamId),
  ],
);

export const channelMembers = pgTable(
  'channel_members',
  {
    id: serial('id').primaryKey(),
    channelId: varchar('channel_id', { length: 255 })
      .references(() => channels.id)
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    addedById: integer('added_by_id').references(() => users.id),
    status: varchar('status', { length: 50 }).default('accepted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('channel_members_channel_user_idx').on(
      table.channelId,
      table.userId,
    ),
    index('channel_members_user_id_idx').on(table.userId),
  ],
);

/**
 * When each user last read each conversation, for unread counts. Covers channels and DMs
 * (DM ids like `dm-3-7` have no row in `channels`, so there is no foreign key on channel_id).
 */
export const chatReadStates = pgTable(
  'chat_read_states',
  {
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    channelId: varchar('channel_id', { length: 255 }).notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.channelId] })],
);

export const tasks = pgTable(
  'tasks',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    status: varchar('status', { length: 50 }).default('todo'),
    priority: varchar('priority', { length: 50 }).default('medium'),
    projectId: integer('project_id').references(() => projects.id),
    sprintId: integer('sprint_id').references(() => sprints.id),
    boardId: integer('board_id').references(() => boards.id),
    boardListId: integer('board_list_id').references(() => boardLists.id),
    order: doublePrecision('order').default(0).notNull(),
    assigneeId: integer('assignee_id').references(() => users.id),
    creatorId: integer('creator_id').references(() => users.id),
    teamId: integer('team_id').references(() => teams.id, {
      onDelete: 'set null',
    }),
    channelId: varchar('channel_id', { length: 255 }).references(
      () => channels.id,
    ),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    estimatedHours: real('estimated_hours'),
    storyPoints: real('story_points'),
    issueType: varchar('issue_type', { length: 50 }).default('task').notNull(), // 'task' | 'story' | 'bug' | 'epic'
    epicId: integer('epic_id'),
    isCommon: boolean('is_common').default(false).notNull(),
    coverColor: varchar('cover_color', { length: 100 }),
    dueDate: timestamp('due_date', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('tasks_workspace_id_idx').on(table.workspaceId),
    index('tasks_project_id_idx').on(table.projectId),
    index('tasks_sprint_id_idx').on(table.sprintId),
    index('tasks_board_id_idx').on(table.boardId),
    index('tasks_board_list_id_idx').on(table.boardId, table.boardListId),
    index('tasks_assignee_id_idx').on(table.assigneeId),
    index('tasks_team_id_idx').on(table.teamId),
    index('tasks_status_idx').on(table.status),
  ],
);

export const taskMentions = pgTable(
  'task_mentions',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('task_mentions_task_user_idx').on(table.taskId, table.userId),
    index('task_mentions_user_id_idx').on(table.userId),
  ],
);

export const taskChecklists = pgTable(
  'task_checklists',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    title: varchar('title', { length: 255 }).default('Checklist').notNull(),
    position: integer('position').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('task_checklists_task_id_idx').on(table.taskId)],
);

export const taskChecklistItems = pgTable(
  'task_checklist_items',
  {
    id: serial('id').primaryKey(),
    checklistId: integer('checklist_id')
      .references(() => taskChecklists.id, { onDelete: 'cascade' })
      .notNull(),
    title: varchar('title', { length: 500 }).notNull(),
    isCompleted: boolean('is_completed').default(false).notNull(),
    position: integer('position').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('task_checklist_items_checklist_id_idx').on(table.checklistId),
  ],
);

export const taskComments = pgTable(
  'task_comments',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('task_comments_task_id_idx').on(table.taskId),
    index('task_comments_user_id_idx').on(table.userId),
  ],
);

export const taskActivities = pgTable(
  'task_activities',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    action: varchar('action', { length: 100 }).notNull(), // e.g. 'created', 'status_changed', 'moved', 'assigned', 'commented'
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('task_activities_task_id_idx').on(table.taskId)],
);

export const timeLogs = pgTable(
  'time_logs',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id').references(() => tasks.id),
    userId: integer('user_id').references(() => users.id),
    projectId: integer('project_id').references(() => projects.id),
    hours: real('hours').notNull(),
    date: timestamp('date', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('time_logs_task_id_idx').on(table.taskId),
    index('time_logs_user_id_idx').on(table.userId),
    index('time_logs_project_id_idx').on(table.projectId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    content: text('content').notNull(),
    senderId: integer('sender_id').references(() => users.id),
    receiverId: integer('receiver_id').references(() => users.id),
    teamId: integer('team_id').references(() => teams.id),
    channelId: varchar('channel_id', { length: 255 }),
    parentId: integer('parent_id'), // For threaded replies
    isEdited: boolean('is_edited').default(false).notNull(),
    attachments: jsonb('attachments'), // Array of { name, url, type, size }
    reactions: jsonb('reactions'), // Record<emoji, userIds[]> e.g. { '👍': [1, 2], '❤️': [3] }
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('messages_channel_created_at_id_idx').on(
      table.channelId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index('messages_channel_id_message_id_idx').on(
      table.channelId,
      table.id.desc().nullsFirst(),
    ),
    index('messages_sender_id_idx').on(table.senderId),
    index('messages_receiver_id_idx').on(table.receiverId),
    index('messages_parent_id_idx').on(table.parentId),
  ],
);

export const files = pgTable(
  'files',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    url: varchar('url', { length: 1000 }), // URL can be nullable if we rely on presigned URLs
    storageKey: varchar('storage_key', { length: 500 }),
    size: integer('size'),
    type: varchar('type', { length: 100 }),
    uploadedById: integer('uploaded_by_id').references(() => users.id),
    projectId: integer('project_id').references(() => projects.id),
    teamId: integer('team_id').references(() => teams.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    // Set for files shared in a chat conversation (channel or DM id); access follows the chat.
    channelId: varchar('channel_id', { length: 255 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('files_workspace_id_idx').on(table.workspaceId),
    index('files_workspace_page_idx')
      .on(
        table.workspaceId,
        table.createdAt.desc().nullsFirst(),
        table.id.desc().nullsFirst(),
      )
      .where(sql`"channel_id" IS NULL`),
    index('files_workspace_project_page_idx')
      .on(
        table.workspaceId,
        table.projectId,
        table.createdAt.desc().nullsFirst(),
        table.id.desc().nullsFirst(),
      )
      .where(sql`"channel_id" IS NULL`),
    index('files_channel_id_idx').on(table.channelId),
    index('files_project_id_idx').on(table.projectId),
    index('files_uploaded_by_id_idx').on(table.uploadedById),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content'),
    projectId: integer('project_id').references(() => projects.id),
    authorId: integer('author_id').references(() => users.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('documents_workspace_id_idx').on(table.workspaceId),
    index('documents_workspace_page_idx').on(
      table.workspaceId,
      table.updatedAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index('documents_workspace_project_page_idx').on(
      table.workspaceId,
      table.projectId,
      table.updatedAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index('documents_project_id_idx').on(table.projectId),
  ],
);

export const meetings = pgTable(
  'meetings',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    organizerId: integer('organizer_id').references(() => users.id),
    teamId: integer('team_id').references(() => teams.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('meetings_workspace_id_idx').on(table.workspaceId),
    index('meetings_organizer_id_idx').on(table.organizerId),
    index('meetings_start_time_idx').on(table.startTime),
  ],
);

export const meetingAttendees = pgTable(
  'meeting_attendees',
  {
    id: serial('id').primaryKey(),
    meetingId: integer('meeting_id')
      .references(() => meetings.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    status: varchar('status', { length: 50 }).default('pending').notNull(), // 'pending' | 'accepted' | 'declined' | 'tentative'
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('meeting_attendees_meeting_user_idx').on(
      table.meetingId,
      table.userId,
    ),
    index('meeting_attendees_user_id_idx').on(table.userId),
  ],
);

export const reports = pgTable(
  'reports',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }).notNull(),
    data: jsonb('data'),
    generatedById: integer('generated_by_id').references(() => users.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('reports_workspace_id_idx').on(table.workspaceId)],
);

export const settings = pgTable(
  'settings',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    key: varchar('key', { length: 255 }).notNull(),
    value: text('value'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('settings_user_id_idx').on(table.userId),
    // One row per key for each user, and one platform-wide row (user_id NULL) per key.
    unique('settings_user_key_unique')
      .on(table.userId, table.key)
      .nullsNotDistinct(),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    workspaceId: integer('workspace_id').references(() => workspaces.id),
    content: text('content').notNull(),
    type: varchar('type', { length: 100 }).default('system').notNull(),
    isRead: boolean('is_read').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('notifications_workspace_id_idx').on(table.workspaceId),
    index('notifications_user_id_idx').on(table.userId),
  ],
);
