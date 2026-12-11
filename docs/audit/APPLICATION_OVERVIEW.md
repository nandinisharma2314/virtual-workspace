# Application overview

Nannex is a multi-tenant collaboration app. An individual registers, receives an owned workspace, then adds teammates through accepted invitations. Workspaces organize projects, boards, tasks, sprint planning, meetings, chat, files, documents, reports and notifications. An independent operator console manages platform users, presentation templates and application defaults.

- 29 pages across the customer app and operator console.
- 148 HTTP handlers and 20 subscribed Socket.IO application events.
- 31 application database tables and nine migration entries at the start of this review.
- Two platform roles, four default workspace roles and a workspace ownership category. Custom roles are data-defined.
- Discovery indexed 311 text files with 56,473 lines. Dependency directories, generated builds, lockfiles, snapshots, binaries, test results and private environment contents are excluded from this source count.

The source establishes collaboration workflows. Equivalent behavior with third-party products, a separate organization entity, recurring tasks or advanced audit logging should not be inferred from deployment guide language.

[Architecture](APPLICATION_ARCHITECTURE.md) · [Pages](PAGE_INVENTORY.md) · [Features](FEATURE_INVENTORY.md) · [Authorization](ROLE_PERMISSION_MATRIX.md)
