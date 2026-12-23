# ADM-06D.2C.5 — Privileged MFA assurance and consumer enforcement

## C5.1 — private assurance predicate candidate (23 December 2026)

Authorized base: master `841544e5f00f0d13512ad5341eea0e40184d685b` (PR #129 merged).
Independent push CI: Backend CI 51262072207 and Frontend CI 51262072313;
672 backend + 266 frontend regression tests, 53 mandatory negative controls,
27 C4 markers, 36 tenant responsive checks. No failures or skipped regression tests.

Scope: Phase 1 authentication. Add a disposable SQL predicate and rollback-only
witnesses; no production migration, application mount, route, runtime grant,
hosted deployment, live activation, expenditure, or B5 gate change. Existing tests
and their registrations are untouched. CI runs the new fixture after the
established mandatory regression suite; acceptance remains pending exact-head CI.

The predicate requires the C4 completion receipt, consumed claim, exact opaque
session ID/version/digest, account/tenant/membership/role, current approved
authority, enrolled credential and key digest, matching four generations and
live lifetime. Benign activity/counter advancement remains valid. No receipt
freshness cutoff intended for commit reconciliation is imported into ordinary
session lifetime. Only a dedicated NOLOGIN fixture role can execute; the
NOLOGIN owner has narrow SELECT grants and a fixed search path. No grant to
general runtime or application roles. A point-in-time boolean is **not**
business transaction authority. This candidate may not be mounted.

The rollback-only witness uses the real C4 database finalizer with synthetic
trusted evidence (not fresh browser assertion proof), validates exact identity
and digest binding, denies another unassured session of the same account,
checks revocation and authority ABA, and preserves benign activity and counter
changes. A later C5 browser and concurrency suite is mandatory.

## Consumer inventory and remaining enforcement

| Boundary | Existing source entry points | Required C5 follow-up |
| --- | --- | --- |
| Password-only opaque issue/read | backend/src/modules/auth/opaque-session.repository.js; opaque-auth-http.js | Deny privileged issuance at repository boundary, retain Driver only while current authority remains Driver; revalidate assurance before read and idle touch. |
| Legacy global JWT | backend/src/modules/auth/auth.service.js; auth.routes.js; backend/src/middleware/authentication.js; authorization.js | Deny legacy privileged issuance and authorization in candidate, including legacy accounts/vehicle/maintenance/fuel routes. |
| Tenant JWT | backend/src/modules/auth/tenant-login.service.js; organization-session.js; tenant-auth.routes.js; backend/src/middleware/tenant-authentication.js; tenant-transaction.js | Deny privileged JWT issuance and every protected transaction, including direct service invocation and promotion. |
| Protected opaque requests | backend/src/middleware/opaque-protected-request.js; opaque-tenant-transaction.js; opaque-legacy-profile.js | Enforce matching assurance under authority/credential/session locks and final commit recheck; enforce cookie/version/CSRF, no forged or copied grants. |
| Recovery and tenant selection | backend/src/modules/auth/password-recovery.cjs; preauth-service.cjs; privileged-session-service.cjs; opaque-session.repository.js | Recovery revokes authority, never creates privileged assurance; deny tenant-switch, refresh and rotation inheritance. No legacy bypass. |
| Step-up and enrollment | backend/src/modules/auth/step-up-integration.cjs; enrollment-service.cjs; enrollment-registration.cjs | Do not mistake enrollment or operation-specific step-up proof for privileged login assurance. |
| Tenant operational and employee routes | backend/src/modules/tenant/tenant.routes.js; authorized-maintenance.service.js; tenant service modules and membership/invitation/history handlers | Review all directly and indirectly invoked service authorization boundaries, including read and write paths. |

This is a working inventory, not a complete proof of every consumer.
Further work: locked authorization boundary and contention/ABA witness; direct
password/JWT/role-promotion/recovery/tenant-switch denial; real browser
cookie/CSRF and every privileged consumer; negative mutation controls; C6
exact-head integrated review. AUTH14, B5 NO-GO and all release gates remain open.

## First candidate CI correction

Exact first head `e0a24b3006ecd7b22f6c77c3355b64495a11e064`:
Backend CI 51263636270 passed all 672 existing registered regressions but failed
at the new PL/pgSQL privilege audit (unparenthesized CASE after IF); the C5 SQL
witness did not run. Frontend CI 51263636237 succeeded. Replace the ambiguous CASE
with explicit IF/ELSIF branches; retain all role/relation checks and reject
sequence access by the assurance owner as well. Exact corrected-head CI pending.

Further consumer scan: direct verifyTenantToken consumers include
`tenant-invitation-accept.cjs`, `tenant-invitation-issue.cjs`,
`tenant-invitation-management-http.cjs`, `tenant-onboarding-renewal.cjs`,
`tenant-membership-mutation.mts`, `tenant-membership-lifecycle.mts`, and
`tenant-employee-history.mts`. Staging-access JWT is a separate ingress gate,
not account assurance. Frontend legacy sessionStorage and Bearer consumers
remain unchanged; cookie-session and CSRF cutover requires full C5 proof.
C5 must also ensure that revocation/identity rebinding cannot restore previously
invalidated session assurance (including direct repository and transaction
paths), and test idle/absolute expiry and valid aging beyond the two-minute
reconciliation window. The isolated C5.1 predicate is not a durable tombstone
or a locked authorization boundary.
