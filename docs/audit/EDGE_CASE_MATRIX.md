# Edge case matrix

| ID | Feature and scenario | Expected result | Evidence and observed outcome | Status |
| --- | --- | --- | --- | --- |
| E01 | Empty, malformed, excessively long or null-containing request input | Reject the invalid request without internal error | QA bad-input suite covers identifiers, login, task titles and nested JSON | Passed in QA |
| E02 | Duplicate email registration and repeated incorrect passwords | Conflict or controlled lockout | QA account and sessions suite | Passed in QA |
| E03 | Bogus, absent, revoked and suspended credentials | Unauthorized | QA session and realtime access suites | Passed in QA |
| E04 | Short-lived connected JWT and unapproved browser socket origin | Disconnect or reject as appropriate | New Socket.IO integration scenarios | Passed in first integration batch |
| E05 | Concurrent acceptance of the same invite | A single acceptance and membership | New concurrent invitation integration scenario | Passed in first integration batch |
| E06 | Concurrent verification of the same email link | One success and one rejection | New email verification integration scenario | Passed in final integration |
| E07 | Modify another workspace's objects or subscribe to its chat | Forbidden or unavailable | RBAC integration and QA tenant paths | Passed |
| E08 | Equal and sub-millisecond file and document timestamps | Page deterministically without omissions inside the fixture | Existing launch-readiness paging coverage | Passed in integration |
| E09 | Browser selects older document version then saves | Preserve newer content and expose conflict details | QA Chrome and document compare-and-set integration | Passed |
| E10 | Browser API offline before list load | Visible error and successful retry | QA outage suite for nine routes | Passed |
| E11 | Network interruption during a call | Reconnect and rejoin without losing other participants | Chrome media suite | Passed |
| E12 | UTC+14, UTC+13, opposite offsets and DST transitions | Correct local calendar interpretation | UTC+14 deadline integration, two Chrome time zones and multiple API offsets. DST transition fixtures remain open. | Partial |
| E13 | 250,000 synthetic files, 200,000 messages and signup check | Bounded reads matching intended result | PostgreSQL query plans in [performance report](PERFORMANCE_REPORT.md) | Measured |
| E14 | Chrome phone and tablet widths | Routes render without clipped layouts at tested sizes | QA screenshots and scroll-width and error checks | Partial. Requested desktop widths and accessibility matrix are open. |
| E15 | Concurrent account deletion, invite issuance limits and later admin changes across replicas | Keep single consistent account and workspace state | Single-instance scenarios exist. Cross-replica and broader concurrency tests are unresolved. | Open |
| E16 | Interrupted remote upload, expired signed URL and storage provider outage | Clean partial artifacts and report recoverable failure | QA covers local round trips and invalid files | Partial. Third-party provider and compensation paths remain unverified. |
| E17 | Authenticated SMTP delivery on patched mail library | Relay accepts a correctly addressed reset message | Socket-based SMTP fixture bound to localhost | Passed in final integration |

Twelve groups passed, one was measured on synthetic data, three were partially verified, and one remains open. No group is marked failed. The QA result JSON records all individual assertions. This matrix groups representative edge cases. A passing group does not imply every input combination in the request has been exercised.
