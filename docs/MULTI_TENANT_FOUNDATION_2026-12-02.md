# Multi-tenant foundation — proposed design and migration acceptance plan

Date: 2026-12-02. Verified baseline: 6b02479. Frontend CI 46834882035: 193/193 tests and 375 layout checks. Backend CI 46834882127: 185/185 across eight suites. Zero reported dependency vulnerabilities. No tenant migration has been executed.

## Decision status

Proposed shared PostgreSQL SaaS model, subject to explicit acceptance of customer isolation and account onboarding policy. Do not represent this design as implemented. Separate global authentication identity from organization membership. Initially support one active organization context per session; multiple memberships are structurally possible, not an enabled feature.

## Entities and invariants

- organizations: immutable internal ID, display name, unique normalized slug, lifecycle status, timestamps. Slug is not authorization. Organization creation requires a controlled provisioning process.
- users: existing global normalized email identity and credentials; preserve current primary keys and email uniqueness. Legacy role/status/employee_id remain until cutover; distinguish account suspension from membership suspension.
- organization_memberships: internal ID, organization_id, user_id, employee_id, role, status, timestamps. Unique organization/user; employee identifier unique per organization when assigned. Pending registration does not confer membership authority. Role changes and revocation must be transactional.
- Tenant administrator is scoped to membership; platform operations are a separate privilege, not a universal bypass using the legacy admin role. Define controlled bootstrap, audit and recovery before activation.
- Sessions: bind selected membership to authenticated user; verify current user, organization and membership status on every protected request. Rotate or revoke sessions on context changes and privilege reductions. Never trust organization ID from request body or browser storage.
- Business records: organization_id NOT NULL after reviewed backfill; immutable ownership except a separately designed audited transfer. Composite unique keys and foreign keys prevent cross-organization references. Assignment history should reference stable membership IDs rather than globally unique employee strings.
- Keep existing numeric record IDs. Decide vehicle plate normalization and ownership-transfer rules explicitly; a plate is not a tenant credential. Financial requests, documents, trips, inspections, incident reports, messages and audit records must reference same-tenant entities.

## Enforcement

Server queries must be scoped by verified context, including lists, aggregates, joins, exports and mutations. Prefer consistent 404 for inaccessible object identifiers and 403 for forbidden role operations. No unrestricted Finance access to driver documents. Drivers access own records and explicitly authorized assigned-vehicle data. Fleet Managers only operate within their organization. Use transaction-local PostgreSQL context with row-level security as defense in depth, after validating context from session. Separate non-owner runtime role without BYPASSRLS, migration role and backup privileges; FORCE ROW LEVEL SECURITY where appropriate. Missing context fails closed. Test connection pool reuse, rollback and context leakage. RLS does not replace tenant-aware foreign keys or business authorization.

## Staged migration

1. Read-only inventory of existing rows, references, duplicates, account status/role, orphaned relationships and assignment consistency. No production secrets or personal data in logs.
2. Candidate 0005 creates organization and membership foundations only; no implicit default company, no auto-assignment of legacy records, no destructive edits. Preserve checksums of 0001–0004. Test empty and populated upgrades and idempotent migration runner.
3. Explicitly approve a legacy ownership mapping using reviewed business evidence. Reject unknown or contradictory ownership; never infer company from email domain or employee ID. No live backfill until mapping accepted and recovery tested.
4. Add nullable tenant references and stable membership references, backfill transactionally, reconcile counts and foreign keys, validate constraints. Do not relax global employee ID uniqueness before dependent references are migrated.
5. Coordinate app cutover and constraints: membership-scoped authorization, session binding, all legacy business queries migrated, then enforce NOT NULL, tenant-aware uniqueness/FKs and RLS. Block non-migrated tenant access; no mixed unscoped/scoped production traffic. Revoke legacy sessions at cutover.
6. Retire legacy role/employee fields only after compatibility and recovery verification. Separate migration and application permissions. Verify staging backup and restore before customer data.

## Acceptance tests

Two organizations with overlapping employee IDs; distinct users and explicit memberships; same-tenant links succeed; cross-tenant FKs fail; no context fails closed; unauthorized guessed object IDs, list filters, joins and exports disclose no other tenant records; role matrix and membership revocation; inactive organization; cross-tenant assignment, maintenance, fuel item and future financial request rejection; session-switch handling; pooled connection isolation; rollback and migration upgrade from populated baseline; no skipped tests. Full-stack browser/API/database coverage required before pilot.

## Pending product decisions

Confirm shared SaaS model, whether one user can actively belong to multiple companies, tenant provisioning and administrator bootstrap, employee ID normalization, vehicle transfer policy, platform support access and legacy ownership mapping. Do not activate organization registration, change production databases, or launch customer tenancy until these are resolved and verified.

## 0005 implementation checkpoint

Additive organization and membership tables implemented. Slugs are lowercase ASCII; employee IDs are trimmed and case-sensitive for now. Approved membership requires a role and employee ID. No default organization, automatic backfill, session changes, tenant access, or RLS activation. Test migration on populated baseline within rollback-only transaction and verify runner idempotence on CI assignment database. Staging application requires separate explicit approval.

## Read-only ownership inventory

Run `node scripts/ownership-inventory.cjs fleet_master_assignment_test` from backend with local test configuration. Requires 0005. Reports aggregate counts only in a repeatable-read read-only transaction; no ownership is inferred from membership existence, and all legacy vehicle and session ownership remains unresolved. Staging requires explicit staging configuration and verified TLS; prefer a dedicated read-only credential. Historical creator status flags are review signals, not proof of invalid historical transactions. No staging inventory executed by this commit.

## Explicit mapping dry run

Local test targets only. Run `node scripts/validate-ownership-mapping.cjs fleet_master_assignment_test /path/to/private-mapping.json` from backend. Format: version 1, reviewReference (nonempty reference to human review), users and vehicles arrays of `{id:"1",organizationId:"2"}` using actual internal IDs as decimal strings. No automatic inference, no writes, no session changes. Requires every legacy user and vehicle to have one explicit proposed owner; rejects unknown/duplicate/missing IDs and contradictory historical/current driver, maintenance and fuel links. This conservative initial format intentionally blocks ambiguous historical transfers and platform-only users until separately reviewed. A passing structural check is not proof of ownership or approval to backfill. Keep actual mapping outside Git. Run again under controlled migration locks before any future backfill; no staging execution enabled.

## 0006 transitional tenant relationships

Nullable organization references and composite foreign keys across vehicles, assignment history, maintenance, fuel proposals/items and session context. Sessions bind membership to the same user as well as organization. Existing records remain unscoped; MATCH SIMPLE permits null transitional relationships. This is not complete tenant enforcement: legacy IDs and memberships may disagree until backfill and cutover, and null child scope can bypass composite checks. Do not expose tenant traffic. The next backfill must validate legacy identity relationships and complete ownership, then enforce nonnull scope, service authorization and RLS. No staging application or ownership transfer authorized.

## Ownership backfill rehearsal

Test-only service acquires migration and table locks, revalidates complete mapping under lock, requires pre-existing memberships matching legacy identity/role/status, refuses already scoped records, updates relationships parent-first and checks row counts. Always rolls back, including on success. No CLI or commit mode, no session updates or grants. Test fixture uses disposable assignment database and cleanup. Real backfill requires a separately reviewed deployment procedure, verified ownership, backup/restore, and cutover guard; no production execution supported.

## Organization context resolver

Standalone, unmounted resolver accepts verified JWT identity (numeric user ID and session UUID) and explicit canonical decimal organization ID. A single joined query verifies session binding, live global account, current approved membership and active organization; membership role supersedes the legacy role, with no fallback. Database errors propagate to the caller. Unit and rollback-only PostgreSQL integration tests cover malformed identifiers, absent scope, cross-company and cross-user requests, role change, membership/account deactivation, suspended organization, idle/expired/revoked sessions. This does not verify JWT itself, bind new sessions, enforce business-record scope or lock authorization across subsequent writes. Future transaction-scoped authorization must handle concurrent revocation. No active route, migrations or staging writes.

## Organization-bound session creation primitive

Unmounted internal function requires already verified numeric user identity, explicit canonical organization ID and dedicated transaction client. Single parameterized statement selects and share-locks current approved account/membership and active organization, then inserts a new UUID session with eight-hour expiry. No global role fallback; no automatic organization choice; denied requests insert no session. Different company selections create distinct sessions. Caller must verify credentials, coordinate JWT expiry/signing and commit before returning token, handle revocation races and never accept verified identity from request input. This is not a login endpoint, session switching service, or tenant cutover. Unit and rollback-only real database tests added. No staging migration or live route changes.

## Tenant transaction boundary

Dormant helper uses dedicated pooled client, explicit role allowlist, bounded lock/statement/idle transaction timeouts, live session and authority SHARE locks, transaction-local fmr.organization_id and fmr.membership_id, precommit authority recheck, rollback and release/discard on failure. Denies pre-existing nonempty tenant context. Real database tests exercise rollback, lock timeout on concurrent membership revocation, subsequent denial and pooled context cleanup. Trusted callback must use same client and tenant predicates, never issue transaction-control commands or external effects. GUCs are not authorization by themselves; RLS and restricted runtime role remain outstanding. No HTTP routes or staging changes. Authorization serializes revocation against in-flight work; revocation is effective after the locking transaction ends. Lock order and concurrency coverage across other future services require further review.

## Tenant vehicle service foundation

Unmounted Fleet Manager-only list/get/create functions use tenant transaction wrapper, explicit organization predicates, bounded keyset pagination and server-derived ownership. Legacy unscoped vehicles excluded. No global driver join; only assigned membership reference, no private driver data. Registration accepts only intended fields, matches existing 20-character columns and bounded integer/year validation. Existing global plate uniqueness is deliberately retained pending ownership/transfer policy; generic conflict still reveals availability of a guessed plate through success/failure, so do not expose this registration service to customers until policy and leakage reviewed. No live routes, RLS or migrations. Integration tests use two Fleet Managers and a Driver, cross-company guessed IDs, legacy row exclusion, pagination, body scope override attempt and generic registration conflict.

## Tenant employee directory foundation

Unmounted read-only services distinguish organization admin membership directory (including pending/deactivated memberships), Fleet Manager approved active driver directory and own-membership access for all authorized roles. Detail queries use canonical decimal membership IDs and organization predicate; inaccessible records return null. Membership role and status are authoritative, not legacy user role or employee ID. Explicit projections omit credentials, email and identity documents. Admin receives separate global account status for interpretation, not authority to mutate global account. Keyset pagination 50 default/100 maximum, no global account deletion or membership transitions in this increment. Real database tests include overlapping employee IDs, wrong roles, inactive drivers and guessed cross-tenant IDs. No live routes or staging writes.

## Tenant assignment foundation

Dormant Fleet Manager-only assignment/unassignment services use verified organization context, stable membership and history IDs, live driver eligibility (approved membership/account, not legal licence or trip readiness), scoped vehicle row locks and the existing legacy driver advisory lock. Transitional dual-write derives global employee FK from the same membership's user, never from company employee ID or request body. Existing global custody constraints remain; generic conflicts can reveal that a resource is unavailable and must be reviewed before activation. Unassignment requires expected active history ID, preventing stale requests from closing later assignments. History closure and vehicle update are atomic. Real PostgreSQL regression covers cross-company/role/pending denials, history preservation, stale IDs and concurrent assignment contention. No new routes, migrations or staging writes. Full cutover must replace legacy global references, add tenant membership custody constraints, coordinate maintenance and safety controls, and review lock ordering and RLS.

## Tenant maintenance safety foundation

Candidate 0007 creates scoped safety withdrawal event records including actor, vehicle, reason, prior status and optional closed assignment with composite same-vehicle/organization FK. Unmounted Fleet Manager services provide bounded scoped maintenance history and atomic safety withdrawal, closing consistent active custody and marking vehicle out of service without creating a maintenance order or approving expenditure. Driver reporting, active-trip coordination, safety release, financial request approval, paid work, completion and readiness remain pending; legacy routes are unchanged and still not tenant safe. Event records are not yet immutable under runtime DB permissions. No staging migration or activation authorized. Tests use isolated PostgreSQL fixtures only.

## Maintenance financial request foundation

Candidate 0008 establishes same-organization maintenance requests and terminal Finance Manager decisions, exact NUMERIC(12,2) RWF amounts, explicit actor memberships and timestamps, and database state constraints. Unmounted services submit directly as submitted (no draft editor yet), approve a positive amount up to requested or reject with mandatory note, and list scoped records using bounded keyset pagination. Requester cannot self-approve even after a role change; concurrent decisions serialize on request row. No expenditure, repair start, payment, reservation of funds, budget balance check, receipt, cancellation, approval expiry or request idempotency implemented yet. Approval records require one-time consumption and work-scope authorization before paid maintenance. Fuel/trip/expense categories require their own validated references and subsequent integration. No staging migration, RLS or live route activation.

## Approval-bound maintenance execution

Candidate 0009 adds optional transitional request and start-actor references with same-organization/vehicle composite FK and unique request consumption. Unmounted start service locks vehicle then approved request; rejects active custody, unapproved/used requests, cross-company or cross-vehicle references and decreasing odometer. Only available or out-of-service unassigned vehicles can start. Work description derives from approved request justification, not client input; maintenance type is generic pending structured work scope. Local service date uses Africa/Kigali as initial deployment default. Actual recorded cost starts at zero; approved amount is not expenditure. Unique binding is retained after completion while record exists; no deletion, cancellation or expiry service is introduced. Database FK does not alone enforce approval status or immutable consumption; restricted role, RLS, financial controls, structured scope, completion and safety readiness remain outstanding. No live route activation or staging migration. Regression covers concurrency, scope, role, unapproved request, odometer and reuse after simulated completion.

## Maintenance completion and readiness evidence

Candidate 0010 adds scoped completion/readiness actors, notes and invoice reference. Dormant completion service locks vehicle and execution record, verifies approved budget, requires exact nonnegative final declared cost within approval, nondecreasing odometer and positive-cost invoice reference. Completion retains maintenance vehicle status. Separate explicit safety confirmation with note, latest record and no active maintenance/custody is required for return to available. Actor and timestamps are recorded; concurrent readiness serializes. Tests extend existing PostgreSQL lifecycle fixture and unit input cases. Invoice reference is not an uploaded or verified invoice; final cost is not a booked payment. Financial reconciliation, actual expenditure ledger, supplementary approvals, inspection evidence and immutable audit/RLS remain pending. Legacy records remain unaffected and legacy routes still bypass new approval rules; no live activation or staging migration.

## Maintenance financial reconciliation

Candidate 0011 adds scoped single-review snapshots with composite execution/request binding, exact approved and declared cost, generated remaining amount, reviewer, decision, note and invoice reference. Dormant Finance Manager service accepts or disputes completed maintenance only; denies original requester, starter and completer even after role changes. Existing approving Finance Manager may reconcile (no independent second-finance-review policy selected). Review is independent of vehicle readiness and never books a payment. Concurrent decisions serialize; listing is scoped to Fleet and Finance Managers. Terminal disputes require a future correction/resolution workflow; no updates/deletes exposed, but database immutability and restricted runtime grants remain pending. Actual invoice authenticity and payment evidence are not verified. Extended PostgreSQL lifecycle fixture and unit coverage; no staging migration or live route activation.

## Tenant fuel draft foundation

Unmounted draft creation uses existing 0006 ownership columns, verifies every vehicle within selected organization, derives actor from membership, stores exact decimal values and computes each combined line in BigInt hundredths with half-up rounding. Limits: 500 items per proposal, 100 proposals per page, decimal strings matching existing numeric widths, total bounded to NUMERIC(14,2). Excluded lines have zero cost. Fleet Managers see organization drafts; Finance Managers see non-draft proposals only. No new migration in this increment. Legacy scoped-but-incomplete proposals require verification/backfill before cutover; no fuel energy type master data, editing, submission/approval, budget reservation, payments or idempotency implemented. Existing live routes remain legacy. Regression covers cross-tenant mixed vehicle input atomic rejection, role and draft visibility, server-derived ownership, exact arithmetic and input validation. No staging writes.

## Fuel submission and financial decision

Candidate 0012 adds one submission snapshot and one terminal decision per proposal, scoped actor FKs, positive submitted total and mandatory decision note. Dormant service allows original Fleet Manager creator to submit, recomputes exact item costs and verifies ownership; Finance Manager may approve full submitted amount or reject, never self-approve after role change. Decision locks proposal and revalidates snapshot including items, month and justification. No partial approval, draft editing, post-submission changes, payment, fund reservation or dispute resolution. Snapshots are append-only by service convention, not protected yet by restricted database grants or triggers. Legacy non-draft proposals without snapshots cannot be decided by this service. Concurrent external/legacy writes must be disabled during coordinated cutover; service checks are not database-wide immutability. No live routes or staging migration. Extended PostgreSQL lifecycle tests and unit inputs.
