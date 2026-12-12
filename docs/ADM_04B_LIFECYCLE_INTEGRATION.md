# ADM-04B — Administrator lifecycle integration acceptance

Baseline: d1edac3faa6671c17921768e70ec4fcd42fdc485. Owner authorized disposable CI only, no migration, grant, hosted deployment, hard deletion or unauthorized merge. B5 NO-GO unchanged.

## Implementation boundary

Existing PRODUCT03D isolated executor, plus ADM04B_INTEGRATION=true, existing integrationAllowed checks and loopback peer address. Routes are dormant otherwise; no general pool mutation fallback. Strict Zod backend inputs and result projections; exact bigint decimal strings, canonical UUID operation ID, actor's verified JWT and live database authority. Current version read and mutation use restricted function calls; committed event readback is exact actor/organization/target/operation scoped. Return explicit conflict on custody or stale state. No credentials in audit or logs, no database session termination, no role or identity changes. Existing approval/rejection routes remain unchanged.

Frontend uses typed exact response and intent validation. Before POST, persist an operation marker in localStorage (organization and target key, actor and role bound in value). Same-origin Web Locks serialize intent acquisition and reconciliation; fail closed if browser storage or locking unavailable. React synchronous in-flight ref prevents double dispatch. Reconciliation is a GET of the exact durable event, never a replay. Only a matching committed event or explicit validated denial of the initial request clears the matching marker. Absence, malformed response, transport failure, other actor or unavailable storage remains unconfirmed. No claim of cross-device pending intent durability: browser-local marker can be lost if storage is cleared, and the database version fence protects stale writes; durable server-side unresolved-intent registry and broader manual reconciliation policy are not in scope without separate design/authorization. The existing pending approval/rejection uncertain marker remains separate.

Deactivation blocks unresolved custody/trips; pre-existing inactive memberships with unrevoked credentials remain blocked by database capability. UI refreshes detail after actions, queries live category lists and counts on navigation, never fabricates counts. No audit-history listing UI or historical read changes under this scope.

## Required evidence

- Existing 826 regression tests, 53 negative controls, 36 responsive checks and scroll/browser markers retained.
- Three new frontend tests of exact lifecycle intent/response and readback, one new real PostgreSQL adapter test of a synthetic exception after actual COMMIT (connection destroyed, event readback, no duplicate). Expected total 830.
- Existing tenant-browser test expanded: actual HTTP authorization, malformed/stale inputs, disabled flag and no-write assertions; actual browser double click, cancel, real committed POST with deliberately discarded successful response, persisted marker across reload, read-only reconciliation, reactivation, category and summary updates. Independently inspect exactly two committed event rows, prior token denied and fresh token accepted after reactivation; peer tenant denied.
- Markers ADM04B_LIFECYCLE_HTTP_DENIALS_VERIFIED, ADM04B_LIFECYCLE_BROWSER_VERIFIED, ADM04B_LIFECYCLE_DATABASE_VERIFIED and ADM04B_COMMIT_ACK_RECONCILIATION_VERIFIED. Evidence pending exact-head CI and review.

Synthetic response/commit acknowledgment faults are not claims of real network outage/recovery, production durability, or independent restore acceptance. Safari/Firefox, device and owner acceptance, cross-device intent reconciliation, operational policy, authentication/recovery/notifications and all hosted release gates remain open. No hosted deployment.

## Exact-head review correction

The review of e60f4c21ad6344c521f71248990baa57dda22198 identified a potential exception in chained version refinements for malformed strings. The expected-version schema now guards canonical decimal syntax before conversion and enforces INT8_MAX-1 independently. Stored counters retain the inclusive INT8_MAX bound. Added one registered integration test and expanded existing HTTP acceptance for 29 malformed/exhausted values under both actions, zero restricted executor checkout for malformed requests, exact HTTP 400 envelope, unchanged tenant memberships, target sessions and audit rows, and exact valid bigint boundaries. Expected full regression count 831 (574 backend and 257 frontend), preserving the 53 mandatory negative controls. Required new markers ADM04B_VERSION_VALIDATION_EXECUTOR_DENIAL_VERIFIED and ADM04B_VERSION_VALIDATION_HTTP_DATABASE_VERIFIED. Corrected-head CI and exact-head review remain pending; prior merge authority does not extend to changed heads.
