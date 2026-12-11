# Audit changelog

- Added source-derived page, API, database, feature and permission inventories with coverage boundaries.
- Enforced open-socket JWT expiry, application-level Origin validation and presence cleanup across disconnect during initialization.
- Made workspace invite accept, revoke and decline preserve terminal state during competing requests.
- Made email verification atomically match and consume the current unexpired token.
- Replaced signup's full-table first-account count with a bounded existence query under the original advisory lock.
- Added regression scenarios for the changed authentication and invitation behavior and extended the disposable SQL benchmark.
- Applied same-major framework security updates for both Next.js applications and the backend HTTP and realtime dependency trees. Runtime npm audit reports zero critical entries in the three deployable packages after the updates.
- Updated the remaining affected WebSocket, source-map and ID-generator transitive packages. Upgraded Nodemailer to 10.1.4 and verified the SMTP transport through a local fixture.
- Centralized full-document navigation on session changes and added browser coverage for the same-site sign-in return path.
- Updated affected build and test dependencies within compatible ranges. The full dependency scan has no critical or high entries. Moderate development advisories are recorded in the security audit.
