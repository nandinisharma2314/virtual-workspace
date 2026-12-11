# Role and permission matrix

There are two platform roles and four seeded workspace roles. Workspace Owner is a separate ownership relationship, giving seven named access categories across both layers. Team, board, project and channel membership add resource-specific checks. Custom workspace roles are data-defined and have no fixed count.

| Category | Boundary |
| --- | --- |
| Platform Admin | Operator mutations and administration routes. Workspace access still depends on workspace membership or ownership. |
| Platform Member | Normal application account. |
| Workspace Owner | All workspace permissions and owner-specific transfer and deletion authority. |
| Workspace Admin | All seeded permission keys, subject to owner-specific checks. |
| Manager, Supervisor, Normal Employee | Seeded defaults below. Existing workspaces and custom roles can differ. |
| Unauthenticated | Account and invitation entry points, public presentation configuration and liveness routes as declared. |

| Permission | Owner | Workspace Admin | Manager | Supervisor | Normal Employee |
| --- | --- | --- | --- | --- | --- |
| `workspace:manage` | ✓ | ✓ | — | — | — |
| `roles:manage` | ✓ | ✓ | — | — | — |
| `members:invite` | ✓ | ✓ | ✓ | — | — |
| `members:remove` | ✓ | ✓ | — | — | — |
| `members:assign_role` | ✓ | ✓ | — | — | — |
| `projects:create` | ✓ | ✓ | ✓ | — | — |
| `projects:read_all` | ✓ | ✓ | ✓ | ✓ | — |
| `projects:read_assigned` | ✓ | ✓ | — | — | ✓ |
| `projects:edit` | ✓ | ✓ | ✓ | — | — |
| `projects:delete` | ✓ | ✓ | — | — | — |
| `projects:assign` | ✓ | ✓ | ✓ | ✓ | — |
| `boards:create` | ✓ | ✓ | ✓ | ✓ | — |
| `boards:read_all` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `boards:read_assigned` | ✓ | ✓ | — | — | — |
| `boards:edit` | ✓ | ✓ | ✓ | ✓ | — |
| `boards:delete` | ✓ | ✓ | ✓ | — | — |
| `tasks:create` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `tasks:read_all` | ✓ | ✓ | ✓ | ✓ | — |
| `tasks:read_assigned` | ✓ | ✓ | — | — | ✓ |
| `tasks:edit_all` | ✓ | ✓ | ✓ | ✓ | — |
| `tasks:edit_assigned` | ✓ | ✓ | — | — | ✓ |
| `tasks:delete` | ✓ | ✓ | — | — | — |
| `tasks:assign` | ✓ | ✓ | ✓ | ✓ | — |
| `sprints:manage` | ✓ | ✓ | ✓ | ✓ | — |
| `teams:manage` | ✓ | ✓ | ✓ | — | — |
| `channels:create` | ✓ | ✓ | ✓ | ✓ | — |
| `files:manage` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `files:delete_any` | ✓ | ✓ | ✓ | — | — |
| `documents:manage` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `documents:delete_any` | ✓ | ✓ | ✓ | — | — |
| `meetings:create` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `meetings:manage` | ✓ | ✓ | ✓ | ✓ | — |
| `reports:view` | ✓ | ✓ | ✓ | ✓ | — |

Task ownership or assignment, file or document authorship, meeting organizer and invitee visibility, and accepted channel membership are additional object checks. Labels are not permission keys. For a particular endpoint use [API inventory](API_INVENTORY.md) and the service it delegates to.
