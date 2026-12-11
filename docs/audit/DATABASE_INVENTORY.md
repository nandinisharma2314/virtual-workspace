# Database inventory

33 application tables are declared in the Drizzle schema. The migration ledger is separate. Foreign keys in the schema enforce references to rows. Workspace compatibility of those references is often checked in services. Membership uniqueness is scoped by workspace, channel, project, board, team or meeting as appropriate. Nullable workspace and project IDs require special attention when reviewing reads of older data.

## users

[schema.ts:19](../../backend/src/database/schema.ts#L19)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `email` | `varchar('email', { length: 255 }).notNull().unique()` |
| `password` | `varchar('password', { length: 255 }).notNull()` |
| `role` | `varchar('role', { length: 100 }).default('Member')` |
| `department` | `varchar('department', { length: 100 })` |
| `status` | `varchar('status', { length: 100 }).default('Active')` |
| `presence` | `varchar('presence', { length: 50 }).default('offline')` |
| `lastActiveAt` | `timestamp('last_active_at', { withTimezone: true })` |
| `avatar` | `text('avatar')` |
| `bio` | `text('bio')` |
| `language` | `varchar('language', { length: 100 })` |
| `timezone` | `varchar('timezone', { length: 100 })` |
| `emailNotifications` | `boolean('email_notifications').default(true).notNull()` |
| `pushNotifications` | `boolean('push_notifications').default(true).notNull()` |
| `inAppNotifications` | `boolean('in_app_notifications').default(true).notNull()` |
| `resetPasswordToken` | `varchar('reset_password_token', { length: 255 })` |
| `resetPasswordExpires` | `timestamp('reset_password_expires', { withTimezone: true })` |
| `passwordChangedAt` | `timestamp('password_changed_at', { withTimezone: true })` |
| `emailVerifiedAt` | `timestamp('email_verified_at', { withTimezone: true })` |
| `emailVerificationToken` | `varchar('email_verification_token', { length: 255 })` |
| `emailVerificationExpires` | `timestamp('email_verification_expires', { withTimezone: true, })` |
| `pendingEmail` | `varchar('pending_email', { length: 255 })` |
| `failedLoginCount` | `integer('failed_login_count').default(0).notNull()` |
| `lockedUntil` | `timestamp('locked_until', { withTimezone: true })` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('users_email_lower_idx').on(sql`lower(${table.email})`), index('users_reset_token_idx').on(table.resetPasswordToken).where(sql`${table.resetPasswordToken} is not null`), index('users_verification_token_idx').on(table.emailVerificationToken).where(sql`${table.emailVerificationToken} is not null`), ]`


## user_avatars

[schema.ts:62](../../backend/src/database/schema.ts#L62)

| Column | Schema definition |
| --- | --- |
| `userId` | `integer('user_id') .primaryKey() .references(() => users.id, { onDelete: 'cascade' })` |
| `contentType` | `varchar('content_type', { length: 50 }).notNull()` |
| `data` | `text('data').notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: Defined on columns where present.


## workspaces

[schema.ts:72](../../backend/src/database/schema.ts#L72)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `slug` | `varchar('slug', { length: 255 }).notNull().unique()` |
| `description` | `text('description')` |
| `logo` | `text('logo')` |
| `ownerId` | `integer('owner_id').references(() => users.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('workspaces_owner_id_idx').on(table.ownerId)]`


## workspace_roles

[schema.ts:87](../../backend/src/database/schema.ts#L87)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `name` | `varchar('name', { length: 100 }).notNull()` |
| `description` | `text('description')` |
| `isSystem` | `boolean('is_system').default(false).notNull()` |
| `permissions` | `jsonb('permissions').notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('workspace_roles_workspace_id_idx').on(table.workspaceId)]`


## workspace_members

[schema.ts:101](../../backend/src/database/schema.ts#L101)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `workspaceId` | `integer('workspace_id') .references(() => workspaces.id) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `roleId` | `integer('role_id').references(() => workspaceRoles.id)` |
| `customRoleLabel` | `varchar('custom_role_label', { length: 100 })` |
| `status` | `varchar('status', { length: 50 }).default('active').notNull()` |
| `joinedAt` | `timestamp('joined_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('workspace_members_ws_user_idx').on( table.workspaceId, table.userId, ), index('workspace_members_user_id_idx').on(table.userId), index('workspace_members_role_id_idx').on(table.roleId), ]`


## workspace_invites

[schema.ts:126](../../backend/src/database/schema.ts#L126)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `workspaceId` | `integer('workspace_id') .references(() => workspaces.id) .notNull()` |
| `email` | `varchar('email', { length: 255 }).notNull()` |
| `token` | `varchar('token', { length: 255 }).notNull().unique()` |
| `roleId` | `integer('role_id').references(() => workspaceRoles.id)` |
| `customRoleLabel` | `varchar('custom_role_label', { length: 100 })` |
| `invitedById` | `integer('invited_by_id').references(() => users.id)` |
| `status` | `varchar('status', { length: 50 }).default('pending').notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `expiresAt` | `timestamp('expires_at', { withTimezone: true }).notNull()` |

Indexes and table constraints: `(table) => [ index('workspace_invites_workspace_id_idx').on(table.workspaceId), index('workspace_invites_email_idx').on(table.email), ]`


## teams

[schema.ts:148](../../backend/src/database/schema.ts#L148)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `leadId` | `integer('lead_id').references(() => users.id)` |
| `managerId` | `integer('manager_id').references(() => users.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('teams_workspace_id_idx').on(table.workspaceId)]`


## team_members

[schema.ts:163](../../backend/src/database/schema.ts#L163)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `teamId` | `integer('team_id') .references(() => teams.id) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `role` | `varchar('role', { length: 50 }).default('member')` |
| `assignedAt` | `timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('team_members_team_user_idx').on(table.teamId, table.userId), index('team_members_user_id_idx').on(table.userId), ]`


## projects

[schema.ts:182](../../backend/src/database/schema.ts#L182)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `teamId` | `integer('team_id').references(() => teams.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `managerId` | `integer('manager_id').references(() => users.id)` |
| `status` | `varchar('status', { length: 50 }).default('active')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('projects_workspace_id_idx').on(table.workspaceId), index('projects_team_id_idx').on(table.teamId), index('projects_manager_id_idx').on(table.managerId), ]`


## project_members

[schema.ts:202](../../backend/src/database/schema.ts#L202)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `projectId` | `integer('project_id') .references(() => projects.id) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `role` | `varchar('role', { length: 50 }).default('member')` |
| `assignedAt` | `timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('project_members_project_user_idx').on( table.projectId, table.userId, ), index('project_members_user_id_idx').on(table.userId), ]`


## boards

[schema.ts:224](../../backend/src/database/schema.ts#L224)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `workspaceId` | `integer('workspace_id') .references(() => workspaces.id) .notNull()` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `bgGradient` | `varchar('bg_gradient', { length: 255 }).default( 'from-indigo-600 to-purple-600', )` |
| `isPrivate` | `boolean('is_private').default(false).notNull()` |
| `creatorId` | `integer('creator_id').references(() => users.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('boards_workspace_id_idx').on(table.workspaceId), index('boards_project_id_idx').on(table.projectId), ]`


## board_lists

[schema.ts:248](../../backend/src/database/schema.ts#L248)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `boardId` | `integer('board_id') .references(() => boards.id, { onDelete: 'cascade' }) .notNull()` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `position` | `integer('position').default(0).notNull()` |
| `accent` | `varchar('accent', { length: 100 }).default('bg-gray-400')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('board_lists_board_id_idx').on(table.boardId)]`


## board_members

[schema.ts:264](../../backend/src/database/schema.ts#L264)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `boardId` | `integer('board_id') .references(() => boards.id, { onDelete: 'cascade' }) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `role` | `varchar('role', { length: 50 }).default('member').notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('board_members_board_user_idx').on(table.boardId, table.userId), index('board_members_user_id_idx').on(table.userId), ]`


## sprints

[schema.ts:283](../../backend/src/database/schema.ts#L283)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `startDate` | `timestamp('start_date', { withTimezone: true })` |
| `endDate` | `timestamp('end_date', { withTimezone: true })` |
| `status` | `varchar('status', { length: 50 }).default('planned')` |
| `goal` | `text('goal')` |
| `sprintNumber` | `integer('sprint_number')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('sprints_workspace_id_idx').on(table.workspaceId), index('sprints_project_id_idx').on(table.projectId), ]`


## channels

[schema.ts:304](../../backend/src/database/schema.ts#L304)

| Column | Schema definition |
| --- | --- |
| `id` | `varchar('id', { length: 255 }).primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `creatorId` | `integer('creator_id').references(() => users.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `teamId` | `integer('team_id').references(() => teams.id)` |
| `isPrivate` | `boolean('is_private').default(false).notNull()` |
| `bgGradient` | `varchar('bg_gradient', { length: 255 }).default( 'from-indigo-600 via-indigo-700 to-purple-800', )` |
| `isTemplate` | `boolean('is_template').default(false).notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('channels_workspace_id_idx').on(table.workspaceId), index('channels_team_id_idx').on(table.teamId), ]`


## channel_members

[schema.ts:327](../../backend/src/database/schema.ts#L327)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `channelId` | `varchar('channel_id', { length: 255 }) .references(() => channels.id) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `addedById` | `integer('added_by_id').references(() => users.id)` |
| `status` | `varchar('status', { length: 50 }).default('accepted').notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('channel_members_channel_user_idx').on( table.channelId, table.userId, ), index('channel_members_user_id_idx').on(table.userId), ]`


## chat_read_states

[schema.ts:354](../../backend/src/database/schema.ts#L354)

| Column | Schema definition |
| --- | --- |
| `userId` | `integer('user_id') .references(() => users.id, { onDelete: 'cascade' }) .notNull()` |
| `channelId` | `varchar('channel_id', { length: 255 }).notNull()` |
| `lastReadAt` | `timestamp('last_read_at', { withTimezone: true }).notNull()` |

Indexes and table constraints: `(table) => [primaryKey({ columns: [table.userId, table.channelId] })]`


## tasks

[schema.ts:366](../../backend/src/database/schema.ts#L366)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `status` | `varchar('status', { length: 50 }).default('todo')` |
| `priority` | `varchar('priority', { length: 50 }).default('medium')` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `sprintId` | `integer('sprint_id').references(() => sprints.id)` |
| `boardId` | `integer('board_id').references(() => boards.id)` |
| `boardListId` | `integer('board_list_id').references(() => boardLists.id)` |
| `order` | `doublePrecision('order').default(0).notNull()` |
| `assigneeId` | `integer('assignee_id').references(() => users.id)` |
| `creatorId` | `integer('creator_id').references(() => users.id)` |
| `channelId` | `varchar('channel_id', { length: 255 }).references( () => channels.id, )` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `estimatedHours` | `real('estimated_hours')` |
| `storyPoints` | `real('story_points')` |
| `issueType` | `varchar('issue_type', { length: 50 }).default('task').notNull()` |
| `epicId` | `integer('epic_id')` |
| `coverColor` | `varchar('cover_color', { length: 100 })` |
| `dueDate` | `timestamp('due_date', { withTimezone: true })` |
| `completedAt` | `timestamp('completed_at', { withTimezone: true })` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('tasks_workspace_id_idx').on(table.workspaceId), index('tasks_project_id_idx').on(table.projectId), index('tasks_sprint_id_idx').on(table.sprintId), index('tasks_board_id_idx').on(table.boardId), index('tasks_board_list_id_idx').on(table.boardId, table.boardListId), index('tasks_assignee_id_idx').on(table.assigneeId), index('tasks_status_idx').on(table.status), ]`


## task_checklists

[schema.ts:406](../../backend/src/database/schema.ts#L406)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `taskId` | `integer('task_id') .references(() => tasks.id, { onDelete: 'cascade' }) .notNull()` |
| `title` | `varchar('title', { length: 255 }).default('Checklist').notNull()` |
| `position` | `integer('position').default(0).notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('task_checklists_task_id_idx').on(table.taskId)]`


## task_checklist_items

[schema.ts:420](../../backend/src/database/schema.ts#L420)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `checklistId` | `integer('checklist_id') .references(() => taskChecklists.id, { onDelete: 'cascade' }) .notNull()` |
| `title` | `varchar('title', { length: 500 }).notNull()` |
| `isCompleted` | `boolean('is_completed').default(false).notNull()` |
| `position` | `integer('position').default(0).notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('task_checklist_items_checklist_id_idx').on(table.checklistId), ]`


## task_comments

[schema.ts:437](../../backend/src/database/schema.ts#L437)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `taskId` | `integer('task_id') .references(() => tasks.id, { onDelete: 'cascade' }) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `content` | `text('content').notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('task_comments_task_id_idx').on(table.taskId), index('task_comments_user_id_idx').on(table.userId), ]`


## task_activities

[schema.ts:457](../../backend/src/database/schema.ts#L457)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `taskId` | `integer('task_id') .references(() => tasks.id, { onDelete: 'cascade' }) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `action` | `varchar('action', { length: 100 }).notNull()` |
| `details` | `jsonb('details')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('task_activities_task_id_idx').on(table.taskId)]`


## time_logs

[schema.ts:474](../../backend/src/database/schema.ts#L474)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `taskId` | `integer('task_id').references(() => tasks.id)` |
| `userId` | `integer('user_id').references(() => users.id)` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `hours` | `real('hours').notNull()` |
| `date` | `timestamp('date', { withTimezone: true }).notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('time_logs_task_id_idx').on(table.taskId), index('time_logs_user_id_idx').on(table.userId), index('time_logs_project_id_idx').on(table.projectId), ]`


## messages

[schema.ts:492](../../backend/src/database/schema.ts#L492)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `content` | `text('content').notNull()` |
| `senderId` | `integer('sender_id').references(() => users.id)` |
| `receiverId` | `integer('receiver_id').references(() => users.id)` |
| `teamId` | `integer('team_id').references(() => teams.id)` |
| `channelId` | `varchar('channel_id', { length: 255 })` |
| `parentId` | `integer('parent_id')` |
| `isEdited` | `boolean('is_edited').default(false).notNull()` |
| `attachments` | `jsonb('attachments')` |
| `reactions` | `jsonb('reactions')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('messages_channel_created_at_id_idx').on( table.channelId, table.createdAt.desc().nullsFirst(), table.id.desc().nullsFirst(), ), index('messages_channel_id_message_id_idx').on(table.channelId, table.id.desc().nullsFirst()), index('messages_sender_id_idx').on(table.senderId), index('messages_receiver_id_idx').on(table.receiverId), index('messages_parent_id_idx').on(table.parentId), ]`


## files

[schema.ts:521](../../backend/src/database/schema.ts#L521)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `name` | `varchar('name', { length: 255 }).notNull()` |
| `url` | `varchar('url', { length: 1000 })` |
| `storageKey` | `varchar('storage_key', { length: 500 })` |
| `size` | `integer('size')` |
| `type` | `varchar('type', { length: 100 })` |
| `uploadedById` | `integer('uploaded_by_id').references(() => users.id)` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `teamId` | `integer('team_id').references(() => teams.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `channelId` | `varchar('channel_id', { length: 255 })` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('files_workspace_id_idx').on(table.workspaceId), index('files_workspace_page_idx').on(table.workspaceId, table.createdAt.desc().nullsFirst(), table.id.desc().nullsFirst()).where(sql`"channel_id" IS NULL`), index('files_workspace_project_page_idx').on(table.workspaceId, table.projectId, table.createdAt.desc().nullsFirst(), table.id.desc().nullsFirst()).where(sql`"channel_id" IS NULL`), index('files_channel_id_idx').on(table.channelId), index('files_project_id_idx').on(table.projectId), index('files_uploaded_by_id_idx').on(table.uploadedById), ]`


## documents

[schema.ts:548](../../backend/src/database/schema.ts#L548)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `content` | `text('content')` |
| `projectId` | `integer('project_id').references(() => projects.id)` |
| `authorId` | `integer('author_id').references(() => users.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('documents_workspace_id_idx').on(table.workspaceId), index('documents_workspace_page_idx').on(table.workspaceId, table.updatedAt.desc().nullsFirst(), table.id.desc().nullsFirst()), index('documents_workspace_project_page_idx').on(table.workspaceId, table.projectId, table.updatedAt.desc().nullsFirst(), table.id.desc().nullsFirst()), index('documents_project_id_idx').on(table.projectId), ]`


## meetings

[schema.ts:568](../../backend/src/database/schema.ts#L568)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `description` | `text('description')` |
| `startTime` | `timestamp('start_time', { withTimezone: true }).notNull()` |
| `endTime` | `timestamp('end_time', { withTimezone: true }).notNull()` |
| `organizerId` | `integer('organizer_id').references(() => users.id)` |
| `teamId` | `integer('team_id').references(() => teams.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('meetings_workspace_id_idx').on(table.workspaceId), index('meetings_organizer_id_idx').on(table.organizerId), index('meetings_start_time_idx').on(table.startTime), ]`


## meeting_attendees

[schema.ts:588](../../backend/src/database/schema.ts#L588)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `meetingId` | `integer('meeting_id') .references(() => meetings.id, { onDelete: 'cascade' }) .notNull()` |
| `userId` | `integer('user_id') .references(() => users.id) .notNull()` |
| `status` | `varchar('status', { length: 50 }).default('pending').notNull()` |
| `respondedAt` | `timestamp('responded_at', { withTimezone: true })` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ uniqueIndex('meeting_attendees_meeting_user_idx').on( table.meetingId, table.userId, ), index('meeting_attendees_user_id_idx').on(table.userId), ]`


## reports

[schema.ts:611](../../backend/src/database/schema.ts#L611)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `title` | `varchar('title', { length: 255 }).notNull()` |
| `data` | `jsonb('data')` |
| `generatedById` | `integer('generated_by_id').references(() => users.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [index('reports_workspace_id_idx').on(table.workspaceId)]`


## settings

[schema.ts:624](../../backend/src/database/schema.ts#L624)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `userId` | `integer('user_id').references(() => users.id)` |
| `key` | `varchar('key', { length: 255 }).notNull()` |
| `value` | `text('value')` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |
| `updatedAt` | `timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('settings_user_id_idx').on(table.userId), // One row per key for each user, and one platform-wide row (user_id NULL) per key. unique('settings_user_key_unique') .on(table.userId, table.key) .nullsNotDistinct(), ]`


## notifications

[schema.ts:643](../../backend/src/database/schema.ts#L643)

| Column | Schema definition |
| --- | --- |
| `id` | `serial('id').primaryKey()` |
| `userId` | `integer('user_id').references(() => users.id)` |
| `workspaceId` | `integer('workspace_id').references(() => workspaces.id)` |
| `content` | `text('content').notNull()` |
| `type` | `varchar('type', { length: 100 }).default('system').notNull()` |
| `isRead` | `boolean('is_read').default(false).notNull()` |
| `createdAt` | `timestamp('created_at', { withTimezone: true }).defaultNow().notNull()` |

Indexes and table constraints: `(table) => [ index('notifications_workspace_id_idx').on(table.workspaceId), index('notifications_user_id_idx').on(table.userId), ]`


## Migration sequence and risk

- `0000–0002` establish the initial model and expand collaboration features.
- `0003` changes task ordering and adds lookup indexes.
- `0004` normalizes existing records and installs scoped membership constraints.
- `0005` migrates legacy timestamps, profile photos, permissions and data relationships. Restore and confirm the expected timezone semantics on a sanitized fixture before using it on an older deployment.
- `0006` replaces the message channel lookup index with composite preview and paging indexes.
- `0007–0008` add file, document and auth lookup indexes. Standard index builds can block writes and require an appropriate deployment window.

See [migration journal](../../backend/drizzle/meta/_journal.json) and [previous benchmark](../../qa/pagination-benchmark.sql).


## auth_sessions

Migration 0010 adds a UUID primary key, account foreign key with cascading deletion, renewal generation, creation timestamp and expiry. The account and expiry index supports deleting expired rows on the next sign-in and account-wide revocation. Account password and status changes delete sessions through a trigger. Session deletion notifies the realtime subscribers. A global expiry cleanup schedule remains open.

## realtime_user_versions

Migration 0011 adds a per-user authorization version. The primary key references users with cascading deletion. Membership, account and role changes advance the version within the mutation transaction. Socket checks compare the version read with the version captured on admission. The socket authorization read uses the primary key and the durable session identifier. Users without a version row start at version zero.
