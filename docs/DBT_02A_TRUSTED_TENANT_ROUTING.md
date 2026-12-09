# DBT-02A — Offline trusted tenant routing contract
Date: 2026-12-09. Candidate based on master b14be777370792d01cb5ce9ed546a4860d68b029; DBT-01 PR60 merged, backend CI #277 and frontend CI #255 successful. Parent: [DBT_01_ARCHITECTURE_INVENTORY.md](DBT_01_ARCHITECTURE_INVENTORY.md) and [CLOUD_DATABASE_PER_TENANT_ADR.md](CLOUD_DATABASE_PER_TENANT_ADR.md).

## Scope
- src/config/tenant-routing.mts is an unmounted strict TypeScript module with erasable syntax, exercised by the existing Node 24 CI via dynamic import from a registered .test.cjs suite. No package dependency or lockfile changes.
- Trusted injected authority and registry readers; explicit configured environment and canonical organization ID; deny wrong/inactive/malformed authority or registry. Adapter must actually authenticate proof, enforce current session lifetime/revocation and directory binding; this module only verifies returned fields, not cryptographic or database evidence. No live adapter exists.
- Immutable internal descriptor with organization, user/membership, session and membership version, role, locator/endpoint identities, credential generation and opaque secret reference. Never expose it to browser or logs. No connection string in descriptor. Secret and local observation comparison functions reject mismatched fields and descriptors not issued by this module. These comparisons do not prove actual database identity or confer business authority. A route can be stale; do not reuse it as an authorization grant.
- No new database, schema, secret, connection, HTTP endpoint, auth path, environment configuration or deployment. Existing shared pool and RLS untouched.

## Tests and gates
Eight registered test cases exercise success with bigint precision, invalid inputs before lookup, forged org and missing/revoked authority, malformed/unavailable registry with sanitized failure, inherited/accessor fields, stale/mismatched secret binding, mismatched local marker/role/status/version and simultaneous independent synthetic routes. Require exact candidate strict TS and full backend/frontend CI, including test registration and npm audits. CI is the runtime verification environment; no locally executed repository suite claimed.

## Next increments (not implemented)
DBT-02B bounded pool lifecycle (single flight, per-tenant/global limits, deadlines and cancellation, eviction, draining, rotation, leases and close failure containment) with injected fake secret resolver and pool factory; no live secrets. DBT-02C compose authority, registry, pool, marker and local membership checks inside the same transaction, one-use authority, precommit rechecks and failure semantics; no automatic fallback or retries. Full exact-commit dependency inventory and statement-level migration analysis remain required before integration/split schema work. DBT-03 uses distinct disposable PostgreSQL databases and restricted credentials only after offline gates pass. DBT-04 cloud pilot requires separate owner authorization. No new production readiness claim.

Rollback: revert isolated PR, no data changes.
