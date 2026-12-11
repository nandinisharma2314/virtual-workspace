# Production readiness

The isolated build and regression environment is usable. A public release depends on resolving the outstanding verification and deployment findings. No production deployment or production access was performed.

## Release gates

1. Verify a clean dependency install in CI and enforce the approved runtime and build dependency policies. Make backend lint an actionable release gate.
2. Provision the first platform administrator before opening public sign-up. Enforce explicit frontend and operator HTTPS origins.
3. Confirm SMTP and object storage on a staging tenant. Verify TURN with separate networks when production calls must work across strict NATs.
4. Restore a recent backup into a disposable database. Apply pending migrations there, validate timestamp and membership transforms if upgrading from older schemas and measure index lock time.
5. Verify backup restoration for PostgreSQL and object storage. For multi-instance use, validate revocation, room membership and Socket.IO adapter behavior.
6. Verify monitoring, request and pool limits, structured redaction, and alert routing. Production capacity and tail latency remain unmeasured.

## Deployment and rollback

Build app and API images through the existing [deployment guide](../../DEPLOYMENT.md). Use a coordinated release window for the previously introduced file/document paging contract. Apply migrations 0009 and 0010 before enabling the updated API replicas. Remove all older HTTP and socket-serving replicas before routing live traffic to the session-aware build. Old verifiers bypass durable session checks and legacy tokens require sign-in again. PostgreSQL LISTEN needs a direct or session-pooled connection. Retain the triggers and session table for a rollback to a session-aware build. Rolling back to a legacy verifier requires a coordinated credential cutover. Retain a compatible app image for rollback and leave additive indexes in place. A restore can reintroduce sessions revoked after the snapshot. Invalidate restored sessions before opening traffic. If restoring older schema is required, use a validated database restore plan and coordinate with post-backup writes. Do not edit applied migration files or use a destructive rollback on a live database.

## Acceptance gates

| Gate | Status | Evidence and remaining work |
| --- | --- | --- |
| A. Code quality | Open | Frontend and admin lint and TypeScript pass. All three builds pass. Phase 3 backend full lint, TypeScript, production build and unit tests pass. Repeat all app gates together before release. |
| B. Functional completeness | Open | The task lifecycle and open project List were verified across modules. Per-control and role-by-role page verification remains incomplete. |
| C. API and database | Open | 79 integration tests and a populated 0003 migration through 0010, backup and restore passed. Exhaustive handler and event verification and additional legacy states remain open. |
| D. Reliability | Open | Concurrent task completion, stale draft handling and existing outage recovery scenarios passed. Two-instance workspace removal, suspension, detected listener loss and listener recovery regressions pass. Durable per-session logout and reconciliation after a missed notification passed. Local directional packet blackholes and a restart during partition passed. Staging routing, production latency and provider faults remain open. |
| E. User experience | Open | Chromium QA and focused Firefox account checks passed. Local WebKit launch is blocked by missing ICU 66 runtime libraries. Accessibility audit and full viewport coverage remain open. |
| F. Release readiness | Open | Restored API health and local SMTP evidence exist. Staging provider checks, production monitoring and controlled first-admin bootstrap remain deployment requirements. |


Phase 6 locally rehearsed old-runtime drainage, migration failure rollback, session cutover and a two-replica authentication check. The rehearsal used a tracked pre-session build output and loopback routing. The exact deployed legacy artifact, staged maintenance routing, direct-ingress isolation and failure monitoring still require operator validation. Password recovery and operator logout gained browser evidence. Overall release acceptance stays open.
