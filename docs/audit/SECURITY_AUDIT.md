# Security audit

Authorization was reviewed at platform, workspace and resource boundaries. The inventory records controller decorators and service calls. The isolated suites exercise credential rejection, cross-tenant access, account suspension and password-change revocation, workspace membership, object reads and socket membership paths. This is a defensive source and regression review.

- **Authentication.** Passwords are bcrypt hashes. Login has account lockout and request throttling. JWT checks include current account status. Reset and verification tokens are conditional single-use writes. Socket connections expire and present browser origins are checked on authentication.
- **Tenant and role access.** The workspace guard resolves active membership. Resource-specific scopes and checks remain necessary for individual task, meeting, file, document and channel operations. Platform Admin is a separate permission layer.
- **Inputs and content.** Nest validation, parameterized Drizzle queries, body and socket limits and file allowlists apply at the relevant boundaries. Browser QA verifies text rendering of markup. Structured covers, images and external link paths need policy-specific checks in staging.
- **CSRF and token exposure.** The current API authenticates mutations through bearer headers. Frontend cookies supply the client or server-rendered app with a credential and are browser-readable. An HTTP-only replacement would require a deliberate CSRF and socket-session design.
- **Files and integrations.** Signed transfer and scope checks protect cloud objects and local development downloads. Tests use the local provider. SMTP delivery, object scanning, storage bucket permissions, lifecycle policies and TURN need dedicated staging checks.
- **Secrets.** Private environment values and Git history were not copied into reports. The deployment guide identifies a previously committed database password. Rotate any matching deployed credential manually and validate it no longer works. Legacy socket query-token compatibility remains a logging exposure if external clients use it.
- **Dependencies.** Runtime advisory audit and any targeted updates are listed in [audit findings](AUDIT_FINDINGS.md) and the verification reports. Findings do not include exploit instructions.

[OWASP Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) · [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

## Runtime dependency check

| Package tree | Before | Final runtime |
| --- | --- | --- |
| Backend | 1 critical, 7 high, 1 moderate | 0 |
| Frontend | 1 critical, 7 high | 0 |
| Operator console | 1 critical, 3 high | 0 |
| QA tooling | 3 high | 0 |

Next.js and its ESLint configuration moved from 16.2.12 to 16.5.0 in both apps. The backend moved platform-express to 11.2.12, proxy-addr to 2.0.8 and engine.io to 6.6.13 through targeted same-major updates. Scoped overrides move the Socket.IO dependencies to ws 8.23.1. Source-map support and the ID generator stayed within their existing majors. Nodemailer 10.1.4 requires Node 20, which matches the Docker image baseline. The upgrade passed a real authenticated SMTP exchange using a localhost fixture. Production provider delivery and TLS policy are separate staging checks.

Counts come from npm audit with `--omit=dev`. Direct and transitive entries can overlap. The audit establishes affected versions from advisory data. It does not establish exploitability or a security certification.

The final scan including development and build tools reports 31 moderate advisory package entries in the backend, 7 in the frontend, 7 in the operator console and 0 in QA. It reports zero high and critical entries in all four trees. Compatible updates included cross-spawn, Handlebars and the WebSocket dependency of the integration-test client. The remaining entries include overlapping tooling dependency chains and need an isolated toolchain upgrade and verification pass.

## Phase 3 realtime revocation

Migration `0009_realtime_revocation.sql` publishes the affected user ID on PostgreSQL commit for covered account and membership writes. A dedicated listener per backend disconnects that user's local sockets. Observed listener failure closes admitted sockets and denies new handshakes until the subscription is re-established. A PostgreSQL session connection is required for LISTEN, so use a direct or session-pooled connection. All replicas serving sockets must run the updated build. The two-instance regression verifies both tabs on a second instance disconnect after workspace membership removal and that suspension blocks HTTP and socket reconnects. Database notification delivery is asynchronous, and the test checks eventual disconnect. It does not measure notification latency or verify a zero-delay cutoff.

Explicit logout still clears browser state only. Per-session server cancellation, custom role-definition changes, password revocation precision, network partitions, rolling deployments and distributed event delivery remain open. The current Socket.IO adapter still serves events and presence on its own replica.

## Phase 4 verification

A dedicated PostgreSQL application name makes the revocation subscription identifiable in connection monitoring. In a loopback-only integration test, terminating the second replica's listener closed both its active sockets. The replica re-established one subscription, denied the account suspended during recovery, and re-admitted the unaffected account. The observed disconnects satisfied the test's five-second window. This covers detected connection loss and authoritative admission after recovery. A silent network partition, intentional notification delay and rolling deploy were not exercised. Persistent session identifiers and server-side logout remain the next distributed-security task.

## Phase 5 durable sessions

Migration 0010 adds PostgreSQL session rows owned by a user. The guard and socket handshake use one indexed lookup to check the durable session and current account. Password and account status changes remove the user's sessions in the same transaction. Account deletion cascades. Session creation locks the account row and rechecks the verified password hash before issuing a credential.

Refresh uses the existing bearer endpoint. An atomic compare-and-increment allows one renewal per generation. Simultaneous tabs get one success and one 409, and the winning tab updates the shared browser token. Earlier bearers retain access until their original expiry. They cannot refresh again. Logout revokes the session and all its prior bearers without affecting separate sign-ins. A lost successful refresh response can require sign-in when the prior credential expires.

Logout is idempotent. Missing, invalid and expired credentials get the same no-content response. HTTP checks after the delete commits reject revoked tokens. Requests admitted before commit may finish. Realtime replicas close the affected session's sockets when they receive the commit-time notification. A five-second reconciliation schedule checks distinct local session IDs in batches of 250. It catches a missed notification and closes all local sockets if an authoritative lookup fails. The entire reconciliation pass has a five-second deadline in addition to the per-query timeout. A stalled pass fails closed. Actual latency also depends on process scheduling. Room membership reconciliation remains open.

Mixed-version rolling deployment is unsafe because older replicas accept signed credentials without checking the session table. Apply 0010, stop or remove old replicas from HTTP and WebSocket traffic, and start only session-aware replicas. Roll out both updated browser applications so their logout controls call the server. Existing tokens without a session claim require sign-in again. Keep older binaries isolated from live traffic. An emergency rollback to an older verifier requires a coordinated credential cutover. No production rollout was performed.

New sign-ins delete expired rows for the same account. A global expiry cleanup cadence still needs to be set from staging volume. Backups can contain sessions revoked after the snapshot. Use an explicit session invalidation or credential cutover before routing traffic to any restored database.

The isolated suite verified revocation after a replica restart. A table lock stalled reconciliation, and the socket closed within the 12-second test window before the connection recovered. A separate test suppressed the session notification and verified reconciliation still closed the socket. These cases cover missed notifications and a stalled query. Packet-drop and deployment rehearsals remain open.

## Phase 6 PostgreSQL partition and recovery

A loopback TCP relay dropped bytes without closing either connection at partition onset. One backend used the relay and a second backend used PostgreSQL directly. The relay leaves each TCP connection established locally while dropping PostgreSQL payload bytes at the application boundary. Tests exercised bidirectional and each single-direction drop. The direct replica revoked sessions through logout and account suspension, changed a password and removed workspace membership while the selected replica was partitioned.

Session and health queries now have a five-second client-side read deadline. Pool checkout and connection establishment retain their own timeout. New HTTP session admission returned 503 when verification was unavailable. New socket admission was denied. The listener uses the original replica database configuration on reconnect. After recovery, revoked credentials were rejected, removed workspace access stayed denied, and valid independent sessions reconnected.

The first bidirectional proxy checkpoint observed an 8,713 ms cutoff. The subsequent three-direction runs observed a maximum cutoff of 8,674 ms. Recovery of valid access took up to 2,445 ms after restoring traffic, including a case where a backend restarted during the bidirectional fault. The last test event reached a revoked socket at 8,439 ms after partition onset in the receive-only case. No probe reached the revoked socket in the send-only case because the notification still traveled to the replica. This demonstrates a bounded window. Existing deliveries can continue until detection. An active-socket reconciliation pass starts on a five-second cadence and has a five-second deadline under normal process scheduling. Memory and production-load timings were not measured. Arbitrary network jitter and mixed-deployment staging verification remain open.

Password recovery maintains the same response for unknown accounts, suspended accounts and provider rejection. Suspended accounts cannot request a token or consume one. Database checks enforce an active account and an unexpired one-time token at the update. Password-reset SMTP success and failure messages omit the recipient, reset token and provider response. The reset link is excluded from production diagnostic logs. Development previews remain fixture-only. Provider timing equivalence and staging email delivery remain open.

A localhost SMTP server that accepted TCP and withheld its greeting exercised the configured timeout. The transport rejected the send inside the measured 9 to 16 second test window. A separate test confirms provider rejection still returns the same public recovery response.

## Phase 7 protected socket delivery

Migration 0011 adds a durable per-user authorization version. Account, role and membership changes advance the version within their database transaction. All application-owned gateway payloads and acknowledgements check the durable session and version before delivery. Inbound events also check the sender. A failed database read drops queued payloads. A missing session, expired bearer or changed version denies delivery and closes the affected socket. PostgreSQL notifications accelerate disconnection, and periodic reconciliation still handles idle sockets.

The authorization read is the ordering boundary. Reads whose snapshot starts after a revocation commit reject the old session or version. Reads already in progress at commit and bytes previously queued to the transport can still complete. A strict on-wire cutoff would require coordination with delivery already in flight. That residual timing tradeoff remains open for explicit security acceptance. Task and board invalidation identifiers still use the existing workspace-wide routing. Their project-level disclosure boundary requires a separate review. Client HTTP requests still enforce resource authorization independently.

The three directional loopback blackholes withheld every probe sent after HTTP confirmed logout. Phase 6 observed delivery 8.439 seconds from fault onset and a maximum socket cutoff of 8.713 seconds. Phase 7 observed a maximum cutoff of 8.617 seconds from fault onset and 8.599 seconds from the confirmed logout response. The database commit itself was not timestamped in the test. Maximum valid-access recovery across Phase 7 runs was 2.628 seconds. A missed-notification test on an otherwise healthy database denied the revoked socket and delivered to an independent session. A role-definition update invalidated stale recipients without a notification.

A 40-socket single-session fan-out used one authorization read and completed in 81 ms in the full integration run. Whole-process CPU usage increased 81,654 µs and heap usage increased 8,238,488 bytes across the fixture. These are synthetic harness measurements with no production load baseline. Remaining cases include commit-vs-emission ordering instrumentation, delayed and duplicate notifications, mixed-session load, and the full directional matrix for password changes, suspension and membership removal.

The delivery queue is bounded at 256 waiting jobs per replica. Overload drops new realtime packets rather than delivering without verification. This is appropriate for confidentiality, but overload recovery and UI reconciliation still need load coverage. Recipient enumeration uses the current local Socket.IO adapter. Cross-replica session enforcement was verified independently of cross-replica application-event fan-out.

## Phase 8 operator response isolation and socket routing review

The operator API binds each request to the bearer and browser session revision captured at dispatch. It checks both when headers arrive and after reading JSON. The authenticated UI remounts when the session changes. Session changes also clear confirmation dialogs and toasts, and a pending confirmation checks the same session before starting a write. A delayed login checks its original session revision before replacing browser credentials. These changes protect operator UI state. They give no transactional rollback guarantee for requests already authorized or committed by the API.

| Outgoing events | Payload and current boundary |
| --- | --- |
| `task_changed` | Action, workspace ID, task ID, board ID and project ID to workspace presence. The task HTTP read uses workspace access plus all-task permission, creator or assignee. |
| `board_changed` | Action, workspace ID and board ID to workspace presence. Private board HTTP reads require creator, board member or all-board permission. |
| `chat_message`, `message_edited`, `message_deleted`, `reaction_updated` | Message data, edited text, deleted ID or reaction details to the conversation room. Conversation access controls channel and DM admission. |
| `conversation_activity` | Conversation and sender metadata, message preview and timestamp to resolved conversation users. |
| `user_typing_start`, `user_typing_stop` | Channel and user identity to an admitted conversation room. |
| `presence_snapshot`, `user_presence` | User IDs and status scoped to common workspace membership. |
| `new_notification` | Notification record to the addressed user's sockets. |
| `chat_error` and acknowledgments | Error or operation result to the originating socket. |
| `invite_video_call`, `join_video_call`, `user_left_call`, `meeting_ended` | Call identifiers, participant identities and invite metadata to conversation or admitted call rooms. |
| `mute_all_participants`, `toggle_in_call_chat` | Room and host control state to admitted call participants. |
| `in_call_message`, `in_call_file`, `webrtc_offer`, `webrtc_answer`, `webrtc_ice_candidate` | Call text, file metadata or signalling payload to admitted call participants. |

The task and board events still expose identifiers and activity independently of the recipient's resource read permission. The durable session gate remains separate from that resource check. A resource visibility patch must preserve removal and reassignment updates for viewers losing access and avoid sending newly protected relationships to those viewers. The previous 40-socket benchmark covers session verification only. The authorization snapshot remains the ordering boundary, and an already authorized payload may still be in flight when revocation commits.

## Phase 9 task and board delivery

Task and board change events are published through PostgreSQL and checked on each receiving replica. The scoped query checks the session expiry, account status and authorization version together with active workspace membership, ownership and the resource rules from the HTTP read paths. Task visibility uses the creator, assignee or all-task permission. Private board visibility uses the creator, board membership or all-board permission. Project access remains a separate HTTP decision. Task events omit linked project and board identifiers.

Reassignment or a public board becoming private sends an identifier-free workspace refresh signal to viewers who lose access. Delete events use relationship data captured at deletion and still check account, session and workspace access when delivered. Private board membership is captured before cascading deletion. The browser reloads the board on a change or reconnect and aborts superseded reads. A privacy transition can still reveal that a workspace view needs refreshing. It carries no resource ID to the audience losing access.

A two-replica fixture passed for task creation, reassignment and deletion, public board creation, a transition to private and private deletion. It asserts delivered payloads, excluded recipients, HTTP parity and anonymous invalidation. The directional partition runs withheld the tested post-logout protected probes. PostgreSQL notifications are transient. Reconnection refreshes current data. The database snapshot boundary still permits a payload authorized before a concurrent revocation to reach the transport.

## Phase 10 authorization regression

The task matrix now covers removing an assignment and restoring it across replicas. The former assignee receives only a workspace refresh signal and the HTTP read returns 404 until reassignment. All three partition directions now exercise a task publication after confirmed logout in addition to the existing protected probe. The revoked sockets received neither payload. The 40-socket fixture still used one authorization read plus publication. Authorization before revocation can still lead to bytes already in flight, and the broader project-membership and role matrix remains open.
### Password change across browser tabs

A deterministic local browser fixture held a password-change response after the database committed. The previous credential returned 401 in both tabs. Before the fix, the second tab cleared the shared credential and the initiating tab discarded its replacement. A short-lived session marker now delays browser cleanup while that session's password change is pending. The marker expires after 20 seconds and is removed when the request settles. Neither the marker nor the browser wait grants HTTP or socket access. The regression also checks duplicate submission from the second tab, persisted password, denial of the previous credential and successful reload of both tabs using the replacement.
