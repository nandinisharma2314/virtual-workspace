# API inventory

152 HTTP handler declarations across 17 controller files. Paths below follow Nest decorators. An empty guard column means the handler has no matching explicit decorator in the inventory. Check the handler, its service, and the application middleware before treating any endpoint as public. The service-call column records direct calls and excludes nested calls. IDs and tenant boundaries still require runtime verification.

| Method | Path | Declared guards or permissions | Direct calls | Source |
| --- | --- | --- | --- | --- |
| GET | `/` | See handler | appService.getHello | [app.controller.ts:8](../../backend/src/app.controller.ts#L8) |
| GET | `/admin/categories` | See handler | adminService.getTemplateCategories | [admin.controller.ts:126](../../backend/src/admin/admin.controller.ts#L126) |
| GET | `/admin/settings` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.getSystemSettings | [admin.controller.ts:131](../../backend/src/admin/admin.controller.ts#L131) |
| POST | `/admin/settings` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.updateSystemSettings | [admin.controller.ts:138](../../backend/src/admin/admin.controller.ts#L138) |
| GET | `/admin/stats` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.getOverviewStats | [admin.controller.ts:35](../../backend/src/admin/admin.controller.ts#L35) |
| GET | `/admin/templates` | See handler | adminService.getTemplates | [admin.controller.ts:107](../../backend/src/admin/admin.controller.ts#L107) |
| POST | `/admin/templates` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.addTemplate | [admin.controller.ts:112](../../backend/src/admin/admin.controller.ts#L112) |
| DELETE | `/admin/templates/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.deleteTemplate | [admin.controller.ts:119](../../backend/src/admin/admin.controller.ts#L119) |
| GET | `/admin/themes` | See handler | adminService.getThemes | [admin.controller.ts:69](../../backend/src/admin/admin.controller.ts#L69) |
| POST | `/admin/themes` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.addTheme | [admin.controller.ts:74](../../backend/src/admin/admin.controller.ts#L74) |
| DELETE | `/admin/themes/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.deleteTheme | [admin.controller.ts:81](../../backend/src/admin/admin.controller.ts#L81) |
| GET | `/admin/users` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.getUsers | [admin.controller.ts:43](../../backend/src/admin/admin.controller.ts#L43) |
| PATCH | `/admin/users/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.updateUser | [admin.controller.ts:58](../../backend/src/admin/admin.controller.ts#L58) |
| GET | `/admin/wallpapers` | See handler | adminService.getWallpapers | [admin.controller.ts:88](../../backend/src/admin/admin.controller.ts#L88) |
| POST | `/admin/wallpapers` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.addWallpaper | [admin.controller.ts:93](../../backend/src/admin/admin.controller.ts#L93) |
| DELETE | `/admin/wallpapers/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | adminService.deleteWallpaper | [admin.controller.ts:100](../../backend/src/admin/admin.controller.ts#L100) |
| PUT | `/auth/email` | UseGuards(AuthGuard, ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.changeEmail | [auth.controller.ts:119](../../backend/src/auth/auth.controller.ts#L119) |
| POST | `/auth/forgot-password` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 5, ttl: 60_000 } }) | authService.forgotPassword | [auth.controller.ts:49](../../backend/src/auth/auth.controller.ts#L49) |
| POST | `/auth/login` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.login | [auth.controller.ts:41](../../backend/src/auth/auth.controller.ts#L41) |
| DELETE | `/auth/me` | UseGuards(AuthGuard) | authService.deleteAccount | [auth.controller.ts:102](../../backend/src/auth/auth.controller.ts#L102) |
| GET | `/auth/me` | UseGuards(AuthGuard) | authService.getProfile | [auth.controller.ts:90](../../backend/src/auth/auth.controller.ts#L90) |
| PUT | `/auth/me` | UseGuards(AuthGuard) | authService.updateProfile | [auth.controller.ts:96](../../backend/src/auth/auth.controller.ts#L96) |
| PUT | `/auth/password` | UseGuards(AuthGuard, ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.changePassword | [auth.controller.ts:108](../../backend/src/auth/auth.controller.ts#L108) |
| POST | `/auth/refresh` | UseGuards(AuthGuard) | authService.refreshSession | [auth.controller.ts:83](../../backend/src/auth/auth.controller.ts#L83) |
| POST | `/auth/logout` | UseGuards(ThrottlerGuard) | authService.logout | Idempotent session revocation. |
| POST | `/auth/register` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.register | [auth.controller.ts:34](../../backend/src/auth/auth.controller.ts#L34) |
| POST | `/auth/resend-verification` | UseGuards(AuthGuard, UserThrottlerGuard)<br>Throttle({ default: { limit: 3, ttl: 3_600_000 } }) | authService.resendVerification | [auth.controller.ts:74](../../backend/src/auth/auth.controller.ts#L74) |
| POST | `/auth/reset-password` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.resetPassword | [auth.controller.ts:57](../../backend/src/auth/auth.controller.ts#L57) |
| POST | `/auth/verify-email` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 10, ttl: 60_000 } }) | authService.verifyEmail | [auth.controller.ts:66](../../backend/src/auth/auth.controller.ts#L66) |
| GET | `/boards` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | boardsService.findAllBoards | [boards.controller.ts:45](../../backend/src/boards/boards.controller.ts#L45) |
| POST | `/boards` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(boards:create) | boardsService.createBoard | [boards.controller.ts:35](../../backend/src/boards/boards.controller.ts#L35) |
| DELETE | `/boards/:id` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.deleteBoard | [boards.controller.ts:65](../../backend/src/boards/boards.controller.ts#L65) |
| GET | `/boards/:id` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.getBoard | [boards.controller.ts:51](../../backend/src/boards/boards.controller.ts#L51) |
| PATCH | `/boards/:id` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.updateBoard | [boards.controller.ts:56](../../backend/src/boards/boards.controller.ts#L56) |
| PATCH | `/boards/:id/cards/move` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.moveCard | [boards.controller.ts:102](../../backend/src/boards/boards.controller.ts#L102) |
| POST | `/boards/:id/lists` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.createList | [boards.controller.ts:72](../../backend/src/boards/boards.controller.ts#L72) |
| DELETE | `/boards/:id/lists/:listId` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.deleteList | [boards.controller.ts:91](../../backend/src/boards/boards.controller.ts#L91) |
| PATCH | `/boards/:id/lists/:listId` | UseGuards(AuthGuard, WorkspaceGuard) | boardsService.updateList | [boards.controller.ts:81](../../backend/src/boards/boards.controller.ts#L81) |
| GET | `/chat/channels` | UseGuards(AuthGuard) | chatService.getChannelsForUser | [chat.controller.ts:94](../../backend/src/chat/chat.controller.ts#L94) |
| POST | `/chat/channels` | UseGuards(AuthGuard) | chatService.createChannel | [chat.controller.ts:108](../../backend/src/chat/chat.controller.ts#L108) |
| DELETE | `/chat/channels/:channelId/invitations/:userId` | UseGuards(AuthGuard) | chatService.revokeInvitation | [chat.controller.ts:160](../../backend/src/chat/chat.controller.ts#L160) |
| POST | `/chat/channels/:channelId/leave` | UseGuards(AuthGuard) | chatService.leaveChannel | [chat.controller.ts:146](../../backend/src/chat/chat.controller.ts#L146) |
| DELETE | `/chat/channels/:channelId/members/:userId` | UseGuards(AuthGuard) | chatService.removeMember | [chat.controller.ts:151](../../backend/src/chat/chat.controller.ts#L151) |
| POST | `/chat/channels/:channelId/read` | UseGuards(AuthGuard) | chatService.markRead | [chat.controller.ts:103](../../backend/src/chat/chat.controller.ts#L103) |
| GET | `/chat/direct-message-users` | UseGuards(AuthGuard) | chatService.getDirectMessageUsers | [chat.controller.ts:86](../../backend/src/chat/chat.controller.ts#L86) |
| GET | `/chat/ice-servers` | UseGuards(AuthGuard) | chatService.getIceServers | [chat.controller.ts:38](../../backend/src/chat/chat.controller.ts#L38) |
| GET | `/chat/info/:channelId` | UseGuards(AuthGuard) | chatService.getChannelInfo | [chat.controller.ts:56](../../backend/src/chat/chat.controller.ts#L56) |
| PATCH | `/chat/info/:channelId` | UseGuards(AuthGuard) | chatService.updateChannelInfo | [chat.controller.ts:61](../../backend/src/chat/chat.controller.ts#L61) |
| GET | `/chat/invitations` | UseGuards(AuthGuard) | chatService.getPendingInvitations | [chat.controller.ts:131](../../backend/src/chat/chat.controller.ts#L131) |
| POST | `/chat/invitations/:channelId/accept` | UseGuards(AuthGuard) | chatService.acceptInvitation | [chat.controller.ts:136](../../backend/src/chat/chat.controller.ts#L136) |
| POST | `/chat/invitations/:channelId/decline` | UseGuards(AuthGuard) | chatService.declineInvitation | [chat.controller.ts:141](../../backend/src/chat/chat.controller.ts#L141) |
| POST | `/chat/members/:channelId` | UseGuards(AuthGuard)<br>UseGuards(UserThrottlerGuard)<br>Throttle({ default: { limit: 30, ttl: 3_600_000 } }) | chatService.addMemberByEmail | [chat.controller.ts:71](../../backend/src/chat/chat.controller.ts#L71) |
| GET | `/chat/messages/:channelId` | UseGuards(AuthGuard) | chatService.getMessagesByChannel | [chat.controller.ts:43](../../backend/src/chat/chat.controller.ts#L43) |
| DELETE | `/chat/messages/:id` | UseGuards(AuthGuard) | chatService.deleteMessage | [chat.controller.ts:126](../../backend/src/chat/chat.controller.ts#L126) |
| PATCH | `/chat/messages/:id` | UseGuards(AuthGuard) | chatService.editMessage | [chat.controller.ts:117](../../backend/src/chat/chat.controller.ts#L117) |
| POST | `/chat/messages/:id/reactions` | UseGuards(AuthGuard) | chatService.addReaction | [chat.controller.ts:173](../../backend/src/chat/chat.controller.ts#L173) |
| GET | `/dashboard` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | dashboardService.getDashboardData | [dashboard.controller.ts:15](../../backend/src/dashboard/dashboard.controller.ts#L15) |
| GET | `/dashboard/roadmap` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | dashboardService.getRoadmap | Workspace and viewer scoped IDs, title filter, limit 1–50 and per-column continuation. [Dashboard controller](../../backend/src/dashboard/dashboard.controller.ts) |
| GET | `/dashboard/calendar` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | dashboardService.getCalendarDay | One scoped local day, up to 20 events and continuation. |
| GET | `/documents` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | documentsService.findAll | [documents.controller.ts:44](../../backend/src/documents/documents.controller.ts#L44) |
| POST | `/documents` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(documents:manage) | documentsService.create | [documents.controller.ts:34](../../backend/src/documents/documents.controller.ts#L34) |
| DELETE | `/documents/:id` | UseGuards(AuthGuard, WorkspaceGuard) | documentsService.remove | [documents.controller.ts:74](../../backend/src/documents/documents.controller.ts#L74) |
| GET | `/documents/:id` | UseGuards(AuthGuard, WorkspaceGuard) | documentsService.findOne | [documents.controller.ts:60](../../backend/src/documents/documents.controller.ts#L60) |
| PATCH | `/documents/:id` | UseGuards(AuthGuard, WorkspaceGuard) | documentsService.update | [documents.controller.ts:65](../../backend/src/documents/documents.controller.ts#L65) |
| GET | `/files` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | filesService.findAll | [files.controller.ts:106](../../backend/src/files/files.controller.ts#L106) |
| POST | `/files` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | filesService.create | [files.controller.ts:96](../../backend/src/files/files.controller.ts#L96) |
| DELETE | `/files/:id` | UseGuards(AuthGuard, WorkspaceGuard) | filesService.remove | [files.controller.ts:141](../../backend/src/files/files.controller.ts#L141) |
| GET | `/files/:id` | UseGuards(AuthGuard, WorkspaceGuard) | filesService.findOne | [files.controller.ts:127](../../backend/src/files/files.controller.ts#L127) |
| PATCH | `/files/:id` | UseGuards(AuthGuard, WorkspaceGuard) | filesService.update | [files.controller.ts:132](../../backend/src/files/files.controller.ts#L132) |
| GET | `/files/:id/download-url` | UseGuards(AuthGuard, WorkspaceGuard) | filesService.generateDownloadUrl | [files.controller.ts:122](../../backend/src/files/files.controller.ts#L122) |
| GET | `/files/dev-download` | See handler | storage.verifyLocalSignature, storage.localPathFor | [files.controller.ts:201](../../backend/src/files/files.controller.ts#L201) |
| PUT | `/files/dev-upload` | See handler | storage.verifyLocalSignature, storage.localPathFor | [files.controller.ts:155](../../backend/src/files/files.controller.ts#L155) |
| GET | `/files/storage-status` | UseGuards(AuthGuard, WorkspaceGuard) | filesService.getStorageStatus | [files.controller.ts:76](../../backend/src/files/files.controller.ts#L76) |
| GET | `/files/upload-url` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | filesService.generateUploadUrl | [files.controller.ts:81](../../backend/src/files/files.controller.ts#L81) |
| GET | `/health` | See handler | appService.checkHealth | [app.controller.ts:13](../../backend/src/app.controller.ts#L13) |
| GET | `/meetings` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | meetingsService.findAll | [meetings.controller.ts:47](../../backend/src/meetings/meetings.controller.ts#L47) |
| POST | `/meetings` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | meetingsService.create | [meetings.controller.ts:36](../../backend/src/meetings/meetings.controller.ts#L36) |
| DELETE | `/meetings/:id` | UseGuards(AuthGuard, WorkspaceGuard) | meetingsService.remove | [meetings.controller.ts:89](../../backend/src/meetings/meetings.controller.ts#L89) |
| GET | `/meetings/:id` | UseGuards(AuthGuard, WorkspaceGuard) | meetingsService.getMeeting | [meetings.controller.ts:61](../../backend/src/meetings/meetings.controller.ts#L61) |
| PATCH | `/meetings/:id` | UseGuards(AuthGuard, WorkspaceGuard) | meetingsService.update | [meetings.controller.ts:80](../../backend/src/meetings/meetings.controller.ts#L80) |
| POST | `/meetings/:id/rsvp` | UseGuards(AuthGuard, WorkspaceGuard) | meetingsService.respondRSVP | [meetings.controller.ts:66](../../backend/src/meetings/meetings.controller.ts#L66) |
| GET | `/projects` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | projectsService.findAll | [projects.controller.ts:41](../../backend/src/projects/projects.controller.ts#L41) |
| POST | `/projects` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(projects:create) | projectsService.create | [projects.controller.ts:31](../../backend/src/projects/projects.controller.ts#L31) |
| DELETE | `/projects/:id` | UseGuards(AuthGuard, WorkspaceGuard) | projectsService.getProjectAccess, projectsService.remove | [projects.controller.ts:100](../../backend/src/projects/projects.controller.ts#L100) |
| GET | `/projects/:id` | UseGuards(AuthGuard, WorkspaceGuard) | projectsService.getProjectAccess, projectsService.findOne | [projects.controller.ts:47](../../backend/src/projects/projects.controller.ts#L47) |
| PATCH | `/projects/:id` | UseGuards(AuthGuard, WorkspaceGuard) | projectsService.getProjectAccess, projectsService.update | [projects.controller.ts:53](../../backend/src/projects/projects.controller.ts#L53) |
| POST | `/projects/:id/members` | UseGuards(AuthGuard, WorkspaceGuard) | projectsService.getProjectAccess, projectsService.assignMember | [projects.controller.ts:67](../../backend/src/projects/projects.controller.ts#L67) |
| DELETE | `/projects/:id/members/:userId` | UseGuards(AuthGuard, WorkspaceGuard) | projectsService.getProjectAccess, projectsService.removeMember | [projects.controller.ts:86](../../backend/src/projects/projects.controller.ts#L86) |
| GET | `/reports/dashboard` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(reports:view) | reportsService.getDashboardData | [reports.controller.ts:14](../../backend/src/reports/reports.controller.ts#L14) |
| GET | `/sprints` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | sprintsService.findAll | [sprints.controller.ts:55](../../backend/src/sprints/sprints.controller.ts#L55) |
| POST | `/sprints` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(sprints:manage) | sprintsService.create | [sprints.controller.ts:40](../../backend/src/sprints/sprints.controller.ts#L40) |
| POST | `/sprints/backlog/tasks` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace<br>RequirePermission(sprints:manage) | sprintsService.assignTasksToSprint | [sprints.controller.ts:75](../../backend/src/sprints/sprints.controller.ts#L75) |
| DELETE | `/sprints/:id` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess, sprintsService.remove | [sprints.controller.ts:151](../../backend/src/sprints/sprints.controller.ts#L151) |
| GET | `/sprints/:id` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess | [sprints.controller.ts:61](../../backend/src/sprints/sprints.controller.ts#L61) |
| PATCH | `/sprints/:id` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess, sprintsService.update | [sprints.controller.ts:137](../../backend/src/sprints/sprints.controller.ts#L137) |
| POST | `/sprints/:id/complete` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess, sprintsService.completeSprint | [sprints.controller.ts:118](../../backend/src/sprints/sprints.controller.ts#L118) |
| POST | `/sprints/:id/start` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess, sprintsService.startSprint | [sprints.controller.ts:103](../../backend/src/sprints/sprints.controller.ts#L103) |
| POST | `/sprints/:id/tasks` | UseGuards(AuthGuard, WorkspaceGuard) | sprintsService.getSprintAccess, sprintsService.assignTasksToSprint | [sprints.controller.ts:90](../../backend/src/sprints/sprints.controller.ts#L90) |
| GET | `/sprints/backlog` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | sprintsService.getBacklog | [sprints.controller.ts:49](../../backend/src/sprints/sprints.controller.ts#L49) |
| GET | `/tasks` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | tasksService.findAll | [tasks.controller.ts:69](../../backend/src/tasks/tasks.controller.ts#L69) |
| POST | `/tasks` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(tasks:create) | tasksService.create | [tasks.controller.ts:59](../../backend/src/tasks/tasks.controller.ts#L59) |
| DELETE | `/tasks/:id` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.remove | [tasks.controller.ts:120](../../backend/src/tasks/tasks.controller.ts#L120) |
| GET | `/tasks/:id` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.getTaskAccess | [tasks.controller.ts:99](../../backend/src/tasks/tasks.controller.ts#L99) |
| PATCH | `/tasks/:id` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.update | [tasks.controller.ts:111](../../backend/src/tasks/tasks.controller.ts#L111) |
| POST | `/tasks/:id/checklists` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.addChecklist | [tasks.controller.ts:127](../../backend/src/tasks/tasks.controller.ts#L127) |
| DELETE | `/tasks/:id/checklists/:clId` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.removeChecklist | [tasks.controller.ts:136](../../backend/src/tasks/tasks.controller.ts#L136) |
| POST | `/tasks/:id/checklists/:clId/items` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.addChecklistItem | [tasks.controller.ts:145](../../backend/src/tasks/tasks.controller.ts#L145) |
| DELETE | `/tasks/:id/checklists/:clId/items/:itemId` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.removeChecklistItem | [tasks.controller.ts:177](../../backend/src/tasks/tasks.controller.ts#L177) |
| PATCH | `/tasks/:id/checklists/:clId/items/:itemId` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.toggleChecklistItem | [tasks.controller.ts:160](../../backend/src/tasks/tasks.controller.ts#L160) |
| POST | `/tasks/:id/comments` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.addComment | [tasks.controller.ts:194](../../backend/src/tasks/tasks.controller.ts#L194) |
| DELETE | `/tasks/:id/comments/:commentId` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.removeComment | [tasks.controller.ts:203](../../backend/src/tasks/tasks.controller.ts#L203) |
| GET | `/tasks/:id/full` | UseGuards(AuthGuard, WorkspaceGuard) | tasksService.getTaskAccess, tasksService.findFullTask | [tasks.controller.ts:105](../../backend/src/tasks/tasks.controller.ts#L105) |
| GET | `/teams` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequireWorkspace | teamsService.findAll | [teams.controller.ts:37](../../backend/src/teams/teams.controller.ts#L37) |
| POST | `/teams` | UseGuards(AuthGuard, WorkspaceGuard)<br>RequirePermission(teams:manage) | teamsService.create | [teams.controller.ts:28](../../backend/src/teams/teams.controller.ts#L28) |
| DELETE | `/teams/:id` | UseGuards(AuthGuard, WorkspaceGuard) | teamsService.getTeamAccess, teamsService.remove | [teams.controller.ts:92](../../backend/src/teams/teams.controller.ts#L92) |
| GET | `/teams/:id` | UseGuards(AuthGuard, WorkspaceGuard) | teamsService.getTeamAccess, teamsService.findOne | [teams.controller.ts:43](../../backend/src/teams/teams.controller.ts#L43) |
| PATCH | `/teams/:id` | UseGuards(AuthGuard, WorkspaceGuard) | teamsService.getTeamAccess, teamsService.update | [teams.controller.ts:49](../../backend/src/teams/teams.controller.ts#L49) |
| POST | `/teams/:id/members` | UseGuards(AuthGuard, WorkspaceGuard) | teamsService.getTeamAccess, teamsService.addMember | [teams.controller.ts:63](../../backend/src/teams/teams.controller.ts#L63) |
| DELETE | `/teams/:id/members/:userId` | UseGuards(AuthGuard, WorkspaceGuard) | teamsService.getTeamAccess, teamsService.removeMember | [teams.controller.ts:82](../../backend/src/teams/teams.controller.ts#L82) |
| GET | `/user-notifications` | UseGuards(AuthGuard) | notificationsService.getUserNotifications | [notifications.controller.ts:21](../../backend/src/notifications/notifications.controller.ts#L21) |
| DELETE | `/user-notifications/:id` | UseGuards(AuthGuard) | notificationsService.remove | [notifications.controller.ts:50](../../backend/src/notifications/notifications.controller.ts#L50) |
| PATCH | `/user-notifications/:id/read` | UseGuards(AuthGuard) | notificationsService.markAsRead | [notifications.controller.ts:37](../../backend/src/notifications/notifications.controller.ts#L37) |
| PATCH | `/user-notifications/:id/unread` | UseGuards(AuthGuard) | notificationsService.markAsUnread | [notifications.controller.ts:42](../../backend/src/notifications/notifications.controller.ts#L42) |
| PATCH | `/user-notifications/mark-all-read` | UseGuards(AuthGuard) | notificationsService.markAllAsRead | [notifications.controller.ts:29](../../backend/src/notifications/notifications.controller.ts#L29) |
| GET | `/users` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | usersService.findAll | [users.controller.ts:30](../../backend/src/users/users.controller.ts#L30) |
| POST | `/users` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | usersService.create | [users.controller.ts:35](../../backend/src/users/users.controller.ts#L35) |
| DELETE | `/users/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | usersService.deleteUser | [users.controller.ts:58](../../backend/src/users/users.controller.ts#L58) |
| PUT | `/users/:id` | UseGuards(AuthGuard, RolesGuard)<br>Roles(Admin) | usersService.updateProfile | [users.controller.ts:40](../../backend/src/users/users.controller.ts#L40) |
| GET | `/users/:id/avatar` | See handler | usersService.getAvatar | [users.controller.ts:76](../../backend/src/users/users.controller.ts#L76) |
| GET | `/workspaces` | UseGuards(AuthGuard) | workspacesService.getUserWorkspaces | [workspaces.controller.ts:58](../../backend/src/workspaces/workspaces.controller.ts#L58) |
| POST | `/workspaces` | UseGuards(AuthGuard) | workspacesService.createWorkspace | [workspaces.controller.ts:52](../../backend/src/workspaces/workspaces.controller.ts#L52) |
| DELETE | `/workspaces/:id` | UseGuards(AuthGuard) | workspacesService.deleteWorkspace | [workspaces.controller.ts:102](../../backend/src/workspaces/workspaces.controller.ts#L102) |
| GET | `/workspaces/:id` | UseGuards(AuthGuard) | workspacesService.getWorkspaceById | [workspaces.controller.ts:86](../../backend/src/workspaces/workspaces.controller.ts#L86) |
| PATCH | `/workspaces/:id` | UseGuards(AuthGuard) | workspacesService.updateWorkspace | [workspaces.controller.ts:92](../../backend/src/workspaces/workspaces.controller.ts#L92) |
| GET | `/workspaces/:id/invites` | UseGuards(AuthGuard) | workspacesService.getInvites | [workspaces.controller.ts:199](../../backend/src/workspaces/workspaces.controller.ts#L199) |
| POST | `/workspaces/:id/invites` | UseGuards(AuthGuard)<br>UseGuards(UserThrottlerGuard)<br>Throttle({ default: { limit: 20, ttl: 3_600_000 } }) | workspacesService.inviteMember | [workspaces.controller.ts:205](../../backend/src/workspaces/workspaces.controller.ts#L205) |
| DELETE | `/workspaces/:id/invites/:inviteId` | UseGuards(AuthGuard) | workspacesService.revokeInvite | [workspaces.controller.ts:217](../../backend/src/workspaces/workspaces.controller.ts#L217) |
| POST | `/workspaces/:id/leave` | UseGuards(AuthGuard) | workspacesService.leaveWorkspace | [workspaces.controller.ts:108](../../backend/src/workspaces/workspaces.controller.ts#L108) |
| GET | `/workspaces/:id/members` | UseGuards(AuthGuard) | workspacesService.getMembers | [workspaces.controller.ts:166](../../backend/src/workspaces/workspaces.controller.ts#L166) |
| DELETE | `/workspaces/:id/members/:userId` | UseGuards(AuthGuard) | workspacesService.removeMember | [workspaces.controller.ts:187](../../backend/src/workspaces/workspaces.controller.ts#L187) |
| PATCH | `/workspaces/:id/members/:userId` | UseGuards(AuthGuard) | workspacesService.updateMember | [workspaces.controller.ts:171](../../backend/src/workspaces/workspaces.controller.ts#L171) |
| GET | `/workspaces/:id/roles` | UseGuards(AuthGuard) | workspacesService.getRoles | [workspaces.controller.ts:128](../../backend/src/workspaces/workspaces.controller.ts#L128) |
| POST | `/workspaces/:id/roles` | UseGuards(AuthGuard) | workspacesService.createRole | [workspaces.controller.ts:133](../../backend/src/workspaces/workspaces.controller.ts#L133) |
| DELETE | `/workspaces/:id/roles/:roleId` | UseGuards(AuthGuard) | workspacesService.deleteRole | [workspaces.controller.ts:154](../../backend/src/workspaces/workspaces.controller.ts#L154) |
| PATCH | `/workspaces/:id/roles/:roleId` | UseGuards(AuthGuard) | workspacesService.updateRole | [workspaces.controller.ts:143](../../backend/src/workspaces/workspaces.controller.ts#L143) |
| POST | `/workspaces/:id/transfer-ownership` | UseGuards(AuthGuard) | workspacesService.transferOwnership | [workspaces.controller.ts:113](../../backend/src/workspaces/workspaces.controller.ts#L113) |
| GET | `/workspaces/invites/:token/preview` | UseGuards(AuthGuard) | workspacesService.getInvitePreview | [workspaces.controller.ts:75](../../backend/src/workspaces/workspaces.controller.ts#L75) |
| GET | `/workspaces/invites/:token/summary` | UseGuards(ThrottlerGuard)<br>Throttle({ default: { limit: 30, ttl: 60_000 } }) | workspacesService.getInviteSummary | [workspaces.controller.ts:34](../../backend/src/workspaces/workspaces.controller.ts#L34) |
| POST | `/workspaces/invites/accept` | UseGuards(AuthGuard) | workspacesService.acceptInvite | [workspaces.controller.ts:64](../../backend/src/workspaces/workspaces.controller.ts#L64) |
| POST | `/workspaces/invites/decline` | UseGuards(AuthGuard) | workspacesService.declineInvite | [workspaces.controller.ts:70](../../backend/src/workspaces/workspaces.controller.ts#L70) |
| GET | `/workspaces/invites/mine` | UseGuards(AuthGuard) | workspacesService.getMyInvites | [workspaces.controller.ts:81](../../backend/src/workspaces/workspaces.controller.ts#L81) |
| GET | `/workspaces/permissions` | UseGuards(AuthGuard) | workspacesService.getAvailablePermissions | [workspaces.controller.ts:47](../../backend/src/workspaces/workspaces.controller.ts#L47) |

## Socket.IO incoming events

20 subscribed application events. The authenticated handshake applies to both gateways. Channel and call authorization are resolved in the gateway and service. This inventory excludes emitted events and transport-level events.

| Event | Handler | Direct calls | Source |
| --- | --- | --- | --- |
| `set_presence` | handleSetPresence | userStatus.set | [chat.gateway.ts:162](../../backend/src/chat/chat.gateway.ts#L162) |
| `join_channel` | handleJoinChannel |  | [chat.gateway.ts:200](../../backend/src/chat/chat.gateway.ts#L200) |
| `leave_channel` | handleLeaveChannel |  | [chat.gateway.ts:216](../../backend/src/chat/chat.gateway.ts#L216) |
| `send_message` | handleMessage | chatService.saveMessage, server.to, logger.error | [chat.gateway.ts:226](../../backend/src/chat/chat.gateway.ts#L226) |
| `edit_message` | handleEditMessage | chatService.editMessage, server.to | [chat.gateway.ts:261](../../backend/src/chat/chat.gateway.ts#L261) |
| `delete_message` | handleDeleteMessage | chatService.deleteMessage, server.to | [chat.gateway.ts:285](../../backend/src/chat/chat.gateway.ts#L285) |
| `add_reaction` | handleAddReaction | chatService.addReaction | [chat.gateway.ts:303](../../backend/src/chat/chat.gateway.ts#L303) |
| `typing_start` | handleTypingStart |  | [chat.gateway.ts:326](../../backend/src/chat/chat.gateway.ts#L326) |
| `typing_stop` | handleTypingStop |  | [chat.gateway.ts:341](../../backend/src/chat/chat.gateway.ts#L341) |
| `invite_video_call` | handleInviteVideoCall |  | [chat.gateway.ts:377](../../backend/src/chat/chat.gateway.ts#L377) |
| `join_video_call` | handleJoinVideoCall | chatService.getCanonicalDmChannelId, chatService.getCallRoomAccess, callHosts.has, callHosts.set, callHosts.get | [chat.gateway.ts:400](../../backend/src/chat/chat.gateway.ts#L400) |
| `leave_video_call` | handleLeaveVideoCall |  | [chat.gateway.ts:442](../../backend/src/chat/chat.gateway.ts#L442) |
| `end_meeting_call` | handleEndMeetingCall | server.to, callHosts.delete | [chat.gateway.ts:460](../../backend/src/chat/chat.gateway.ts#L460) |
| `mute_all_participants` | handleMuteAllParticipants |  | [chat.gateway.ts:484](../../backend/src/chat/chat.gateway.ts#L484) |
| `toggle_in_call_chat` | handleToggleInCallChat |  | [chat.gateway.ts:516](../../backend/src/chat/chat.gateway.ts#L516) |
| `in_call_message` | handleInCallMessage |  | [chat.gateway.ts:566](../../backend/src/chat/chat.gateway.ts#L566) |
| `in_call_file` | handleInCallFile |  | [chat.gateway.ts:576](../../backend/src/chat/chat.gateway.ts#L576) |
| `webrtc_offer` | handleWebRtcOffer |  | [chat.gateway.ts:601](../../backend/src/chat/chat.gateway.ts#L601) |
| `webrtc_answer` | handleWebRtcAnswer |  | [chat.gateway.ts:610](../../backend/src/chat/chat.gateway.ts#L610) |
| `webrtc_ice_candidate` | handleWebRtcIceCandidate |  | [chat.gateway.ts:619](../../backend/src/chat/chat.gateway.ts#L619) |

### Phase 9 socket contract

Authorized recipients of `task_changed` receive `workspaceId`, `action` and `taskId`. Authorized recipients of `board_changed` receive `workspaceId`, `action` and `boardId`. An access-loss invalidation carries only `workspaceId` under the corresponding event name. Clients refetch using the recipient's own HTTP authorization. Older clients that filter task events on `boardId` must upgrade with the API.
