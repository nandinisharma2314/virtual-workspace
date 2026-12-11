# User journeys

| Actor | Main workflow | Alternate or interrupted flow | Evidence |
| --- | --- | --- | --- |
| Visitor | Register, receive a workspace, verify email, sign in | Existing email, invalid form, lockout, reset password or return to invitation | API and Chrome QA account scenarios |
| Workspace Owner | Configure roles, invite, create project, assign tasks, plan sprint and open reports | Wrong email, pending or declined invitation, stale role, transfer ownership or delete | RBAC and QA invitation and ownership paths |
| Workspace Admin | Manage workspace and resources within granted powers | Cannot substitute platform permissions or ownership authority | API guard and owner checks |
| Manager | Create project, invite or assign teammates, use boards and sprint planning | Grant attempts beyond own rights and delete actions restricted by permission | Seeded matrix and integration suite |
| Supervisor | Coordinate assignments, run sprint and review reports | Mutation denied when role lacks the matching key | Seeded matrix and integration suite |
| Normal Employee | Join via invite, work assigned tasks, attend meeting, share files and collaborate in chat | Wrong tenant, revised task access, revoked channel, file failure and document save conflict | QA employees, browser collaboration and integration |
| Custom role | Enter the workspace and see actions for assigned capabilities | Role edit applies to later server checks and may revoke resource access | Service tests and rule inspection, browser coverage incomplete |
| Platform Admin | Sign in to operator UI, page/search users, manage moderation and catalog | Platform Member denied, essential administrator protection, invalid updates | QA console, authorization suites and source review |

Closing a dialog, refreshing, navigation during slow requests, and multi-tab changes are treated as separate scenarios. The presence of tested API methods does not verify every step in a role-specific browser journey.
