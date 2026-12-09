# DBT-01 — Database-per-tenant architecture inventory and threat model
Date: 2026-12-09. Status: proposed for review; documentation only. Baseline master d431007379f1f08023138328c78d3eacf021f97d, backend CI #275 (48255420761), frontend CI #253 (48255420659): 328 + 242 tests passed, zero failures/skips/cancellations, zero npm audit findings. No hosted configuration or deployment verified. Parent decision: [CLOUD_DATABASE_PER_TENANT_ADR.md](CLOUD_DATABASE_PER_TENANT_ADR.md). Existing shared RLS model remains active until separate authorized cutover.

## 1. Inventory and boundaries
The current backend exports one pg Pool from src/config/database.js, using DATABASE_URL or individual DB fields, max 10, idle 30s, connect 5s, verified TLS only when explicitly configured. A new router must not import this pool as a fallback. Production-like hosted paths must enforce verified TLS and explicit environment/tenant identity.

Direct imports identified by repository search for config/database.js (15 runtime source files plus bootstrap):
- Health: src/modules/health/health.routes.js; distinguish process liveness from authorized dependency readiness; never enumerate tenant endpoints.
- Identity/control candidates: src/modules/auth/auth.routes.js, tenant-auth.routes.js, tenant-login.service.js, auth.service.js; src/modules/accounts/registration.service.js; src/middleware/authentication.js; src/modules/administration/admin-bootstrap.service.js; backend/bootstrap.js. Split global account authentication from tenant membership lifecycle; legacy bootstrap must never run against arbitrary tenant targets.
- Mixed identity/tenant: src/modules/accounts/accounts.routes.js and src/modules/tenant/tenant.routes.js. Classify endpoints individually; tenant.routes passes shared pool to scoped services for vehicles, employees, custody, trips, expenses, maintenance, budgets, execution, reconciliation, fuel, documents and messages.
- Operational legacy: src/modules/maintenance/maintenance.routes.js, maintenance.service.js; src/modules/vehicles/vehicles.routes.js; src/modules/fuel-planning/fuel-planning.routes.js; src/modules/assignments/assignment.service.js. Do not repoint wholesale.
- Indirect/injected: organization-context joins users, sessions, organizations and memberships in one transaction; opaque-protected-request preflight reads from injected pool and binds a one-use grant to that pool; opaque-tenant-transaction locks account, membership/org, session and rechecks session time in same transaction. These assumptions cannot be carried across databases. Keep legacy paths unchanged until replacements verified.
- Search also surfaced 9 direct test imports (health, assignment unit/integration, tenant browser/API, bootstrap integration, authentication API, maintenance integration/API) and agent guidance. Migration/ownership scripts create separate pools; they are not authorized tenant provisioners.
Inventory is search-based, not a complete AST/dependency audit. Before DBT-02 integration or any route migration, enumerate all pg Pool/Client constructors, aliases, dynamic imports, injected clients, workers, scripts and route call sites at exact commit using a reproducible repository scan; classify unrecognized consumers as blocked. No assertion that inventory is exhaustive.

## 2. Ownership and identity model
| Authority | Owns | Must not own |
| --- | --- | --- |
| Control database | Global stable user ID, normalized email, password digest, account status/version, global session digest/version and expiry, org registry and lifecycle, membership routing projection, immutable locator ID, opaque secret reference, credential generation, reported schema readiness | Operational records, document bytes, raw database passwords or authoritative local roles |
| Tenant database | Provisioner-written immutable org/locator/environment marker (runtime read-only), local identity references without passwords, local membership role/status/employee ID/version, business records and evidence, audit and transactional outbox | Global credentials, other tenants' records, global session authority |
| Secret manager | Environment- and locator-bound runtime connection credential and rotation generation | Browser-accessible secrets |
| Restricted provisioner | Tenant project/database, grants, marker, migrations and readiness publication | Business request privileges |

Preserve existing canonical decimal bigint organization/membership IDs at the API boundary and stable global user IDs. Membership identifiers and record IDs are tenant-scoped; global references use org + ID. Never identify membership by email domain or employee ID. Local reference rows must replace cross-database FKs; validate reference linkage and versions during provisioning and reconciliation. Keep composite same-org FKs, transaction-local scope, RLS and restricted read/write roles. Do not replicate password hashes into tenant databases. Control-plane directory may deny but cannot grant authority.

## 3. Migration dependency graph (grouped planning inventory)
The authoritative source is backend/database/migrations/ (0001–0021); historical SQL elsewhere is not executed. Preserve all existing checksums.
| Group | Dependency and split |
| --- | --- |
| 0001 baseline | users/session identity plus vehicles, maintenance and fuel tables with shared FKs; new control and tenant baselines needed, not replaying this unchanged everywhere |
| 0002 assignment history; 0003 maintenance integrity | Operational tables and legacy users/vehicle links; replace identity links with local references while retaining history/integrity |
| 0004 normalized email identity | Global identity uniqueness only |
| 0005 organization foundation | organizations, organization_memberships; local membership currently FK to global users, split into control registry/projection and authoritative local references/membership |
| 0006 tenant relationships | Depends on 0001–0005; adds organization-scoped operational relationships and user_sessions membership binding; recreate local operational composite FKs, control session binding via stable external IDs |
| 0007 safety withdrawals → 0008 maintenance finance → 0009 approval binding → 0010 completion evidence → 0011 reconciliation | Preserve existing vehicle, maintenance and membership dependencies and finance/safety authorization chain within tenant |
| 0012 fuel approval | Tenant fuel proposals/items and membership approval evidence |
| 0013 trip planning → 0014 authorization/dispatch → 0015 execution/expenses → 0016 settlement | Tenant vehicle, membership, trip and financial evidence dependencies; retain atomic settlement and constraints |
| 0017 document register → 0018 file quarantine | Tenant-owned vehicle or driver membership; document metadata/files/access evidence stay local |
| 0019 operational row security | Applies after operational tables, preserve and extend for new local authority model |
| 0020 tenant messages | Tenant membership references, scoped messaging and policies |
| 0021 opaque session storage | Control session digest, unique versions and lifetime constraints; legacy sessions stay in existing DB until cutover/revocation |
This graph groups migration dependencies; it is not a verified statement-level FK/trigger/policy graph for every SQL file. Before creating split migrations, extract actual catalog and DDL dependencies for each group, including privileges, indexes, triggers and sequences; reconcile with baseline. Separate new migration histories and explicit target marker checks for control and tenant tracks. Existing migrate.cjs allowlist, checksum validation, advisory transaction lock, database identity/version checks and rollback are safety patterns, not permission to expand staging/live allowlists. No migrations on requests.

## 4. Request and concurrency semantics proposed for offline contract
1. Authenticate global session against control authority, validate expiry/account/version and selected organization; a missing, stale, revoked or ambiguous directory denies. An authenticated ID is not sufficient authorization.
2. Obtain trusted immutable locator and credential generation from registry only. Secret resolver checks environment/org/locator/generation binding. Pool cache key includes environment, org, locator/endpoint identity and credential generation; hard global and per-tenant bounds, single-flight creation, timeout/backpressure, reference-counted leases and idle eviction. No credential-bearing keys or logs.
3. Begin tenant transaction on leased client. Verify provisioner-written marker (not caller session settings), runtime privileges, schema compatibility, local active org and membership/version, expected role; deny mismatch and discard suspect connections. Use same client and scoped predicates; RLS remains defense in depth. Local authority locks held through commit serialize local membership revocation with business effects.
4. For sensitive operations recheck control authority/version and local authority before commit. Any unavailable/ambiguous control check denies/rolls back. There is no atomic cross-database commit: global revocation can occur between final control check and tenant commit. Proposed semantics: operations admitted by the final successful control check may finish; new checks after committed global revocation deny. Do not claim instantaneous distributed revocation. Define stronger fencing if required before enabling high-risk mutations. No external side effects in callback; use tenant transactional outbox and idempotent downstream delivery.
5. Tenant revocation commits local role/status/version and outbox event together. Update directory asynchronously with idempotent event IDs, monotonic versions, replay-safe processing; stale projection may deny access but must never override local denial. Never use cross-db distributed transaction assumptions. Unknown commit outcome requires operation lookup/reconciliation, not blind retry.
6. Rotate credentials by generation, drain old pools and reverify marker. For tenant suspension, local authorization denies, directory is invalidated and pools drained; global account disable/session revoke remains control authority. No fallback to shared DB or another tenant, including on missing registry, timeouts or schema mismatch. Safe generic client errors; correlation ID and sanitized internal reason only.

## 5. Threat model and acceptance tests
| Threat | Required countermeasure / negative test |
| --- | --- |
| Forged org, membership, record IDs | Verified session, trusted registry, local role and scoped record lookup; forged/foreign IDs rejected |
| Registry or secret mismatch | Immutable expected tenant/locator/environment marker and secret binding; wrong target fails before business SQL |
| Stale local role or stale central directory | Local authoritative version/locks; stale approval cannot grant; revocation races explicitly tested |
| Global session revoke/outage | Control verification at admission and sensitive precommit; fail closed; document non-atomic final-check boundary |
| Connection pool confusion/exhaustion | Distinct cache keys, bounded leases and creation, idle eviction, rotation and failure tests; B outage cannot route to A |
| Cross-project credential access | Separate restricted credentials, no owner runtime, direct A-to-B login denied in CI/cloud pilot |
| Excessive data privileges | RLS + same-org FKs + least privilege + read-only marker; no tenant-visible control credentials |
| Partial provisioning or migration | Quarantine, versioned idempotent workflow, explicit readiness, checksum/marker verification, no request-path migrations |
| Credential leakage / logs / browser | Server-side secret manager; redact connection details, tokens, passwords, document bytes; no real secrets in tests |
| Cross-db partial completion/retry | Tenant outbox, idempotency/version fences, reconciliation on uncertainty, no blind write retry |
| Backup or restore leakage | Isolated encrypted tenant/control backups, authorized per-tenant restore and identity marker verification |
| UI/cache/worker cross-org leakage | Tenant-scoped cache and job identity, clear on switching/revocation, role/record access tests |

## 6. Gates and rollback
DBT-01 is design/inventory only; no new runtime dependency, route, config, migration or cloud resource. Revert this document PR to remove the candidate design; existing master remains recovery point. DBT-02 offline TS contracts using fake pool/secret/registry adapters; cover denial, mismatch, unavailable dependency, concurrency, limits, rotation, lease cleanup and no fallback, with strict typecheck and registered tests. DBT-03 two disposable PostgreSQL databases and distinct roles/markers; existing shared RLS suites retained. DBT-04 cloud synthetic pilot requires separate approval of region, cost, quotas, TLS, secret storage, restore and credentials; no existing staging data copy. DBT-05 Administrator vertical slice, read before mutations; DBT-06 mapping/reconciliation and separate cutover authorization. Follow parent ADR rather than introducing new task numbering. No claim of production readiness or complete security.
