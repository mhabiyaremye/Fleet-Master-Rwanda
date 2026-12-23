# Fleet Master Rwanda

> **2026-12-15 progress checkpoint:** See [REPO-01 governance and release readiness](REPOSITORY_GOVERNANCE.md) for current evidence and priority sequence. The dated baseline below is historical; do not interpret its outstanding items as current status without reconciliation. ADM-06A/B/C/D.1/D.2A have CI evidence, but hosted release remains blocked. PR #122 remains a separate dependency-adoption candidate until reviewed and merged. B5 NO-GO.

## Engineering & product handbook
**Version:** 1.0 — proposed for owner review  
**Date:** 8 December 2026  
**Owner:** Habiyaremye Mustakim  
**Inspected baseline:** master `dc41e56bdfcabe9361114c2c327de1aac2539594`  
**Separate candidate:** PR #50, `4b0847b7106c277c411bf1fe78fb9e3025593a31`, both CI checks passed; not merged or hosted-accepted at preparation.  
**Classification:** Proprietary internal engineering reference. Do not distribute secrets, customer records or private evidence.

### How to use this handbook
This is the entry point for maintainers, reviewers, new developers and product owners. It consolidates established repository conventions and owner-approved security requirements; new process rules are proposed for approval in this PR. It is not a substitute for source code, tests, architecture decisions, release authorization or legal/security review. If documents disagree, reconcile against the exact code, newer approved ADR/security requirement and current engineering master plan; record the decision, never silently choose. Historical claims are not current release evidence. A merged PR is not proof of deployment or customer readiness.

Read [engineering master plan](ENGINEERING_MASTER_PLAN.md), [workflow acceptance checklist](WORKFLOW_ACCEPTANCE_CHECKLIST.md), [architecture decisions](ARCHITECTURE_DECISIONS.md), [authentication acceptance matrix](AUTHENTICATION_SECURITY_ACCEPTANCE_MATRIX.md), [tenant cutover runbook](TENANT_CUTOVER_RUNBOOK.md), and [frontend guide](FRONTEND_UI_GUIDE.md). The handbook must be kept current when a contract, environment, design system or approved requirement changes.

## 1. Product purpose and boundaries
FMR helps organizations operating fleets in Rwanda control vehicle custody and availability, plan journeys, manage drivers, record maintenance and fuel budgets, coordinate independent financial authorization, keep compliance documents and communicate with authorized participants. Intended customers include hotels, NGOs and logistics operators; validate needs before promising contractual scope. January 2027 is a conditional pilot target, not permission to skip gates.

The system is a modular monolith first. Do not add microservices, payment initiation, GPS/IoT, payroll, public document sharing or speculative functionality without an approved problem statement and architecture decision. Never fabricate a connected capability, zero balance, available vehicle or empty register when information has not been retrieved.

### Roles and authority
| Role | Purpose | Boundary |
|---|---|---|
| Administrator | Account review, approval/rejection, deactivation/reactivation; organization membership administration in the target tenant model | Cannot automatically inherit finance/fleet authority; privileged actions require server policy; deletion safeguards and confirmation remain |
| Fleet Manager | Register and manage vehicles, assign approved drivers, initiate trips, maintenance and budget proposals, coordinate documents and communication | Cannot approve own financial request or record an unverified payment; never infer vehicle readiness from budget approval |
| Driver | Own authorized assignment, journeys, departure/return, expenses, documents and messages | No fleet-wide or other driver's confidential records; never certify roadworthiness through a sample preview |
| Finance Manager | Review versioned requests, approve/reject, record externally completed payment and reconcile spending | No dispatch or safety authorization by virtue of finance role; no transfer initiation |
The live role, account status and active organization membership are server authority. UI visibility is not authorization. Use the existing exact role strings (admin, Fleet Manager, Driver, Finance Manager). Review role policy for every endpoint and resource.

## 2. Architecture and technical stack
```mermaid
flowchart TD
 B[Browser React] --> H[Express HTTP and security boundary]
 H --> A[Authentication and authorization]
 A --> S[Module validators and services]
 S --> T[Scoped transactions and repository queries]
 T --> D[(PostgreSQL)]
 G[GitHub exact commit] --> C[Frontend and backend CI]
 C --> R[Reviewed manual staging release]
 R --> H
```
| Technology | Responsibility |
|---|---|
| Node.js 24, npm | Server runtime, locked dependencies and scripts |
| React 19, React Router 7, Vite 8 | Browser UI, routes, development proxy, production build |
| Express 5 | HTTP endpoints, middleware, health and frontend serving |
| PostgreSQL 16+ / pg | Authoritative relational data, transactions, constraints and tenant policies |
| bcryptjs, jsonwebtoken | Current password verification and legacy JWT transport; opaque sessions are the gated target |
| node:test, Vite SSR, ESLint, Python/ChromeDriver/Chromium | Unit, rendering, lint, API, database and browser tests |
| GitHub Actions | Independent repeatable verification |
| Render, Neon | Protected hosted staging application and database |
Use package-lock.json for exact dependency resolution, not the major versions above. Backend uses CommonJS, frontend ESM. In local development Vite proxies configured endpoints to Express; hosted frontend and API share an origin. No new cross-origin transport without ADR and threat review.

### Code map
- `backend/src/server.js`: startup; `backend/src/app.js`: application assembly, HTTP security, JSON parsing, health, staging access, route mounting and frontend serving.
- `backend/src/config/`: environment/database/HTTP configuration. `middleware/`: request security. `modules/`: accounts, administration, assignments, auth, communications, documents, fuel-planning, health, maintenance, tenant, trips, vehicles.
- `backend/database/migrations/`: authoritative numbered SQL 0001–0021 at inspected baseline; `database/privileges/`: restricted-role grants. Historical SQL elsewhere is not a second migration source.
- `backend/scripts/`, `backend/tests/`: migration and verification utilities and test suites.
- `frontend/src/App.jsx`, `routes/`: route composition/protection. `features/`: role and workflow UI. `services/`: transport/session clients. `shared/components/`, `shared/layouts/`, `shared/styles/`: reusable design system.
- `frontend/tests/` and `frontend/tests/browser/`: real component rendering and browser assertions.
- `.github/workflows/`: frontend/backend CI. `scripts/`: exact-commit auth inventory and result verification.
- `docs/`: ADR, implementation records, acceptance evidence and runbooks; `README.md`: setup and ownership.

### Operating modes (do not confuse them)
Default legacy mode mounts global auth/accounts/vehicles/maintenance/fuel routes. Tenant-only mode mounts /api/tenant/auth and /api/tenant, excludes global business routes. Mixed integration mode is test-only. App currently rejects tenant flags in NODE_ENV=production. VITE_TENANT_ONLY_MODE must match backend mode. Do not change NODE_ENV or remove guard to force a deployment. Existing hosted legacy release identity and database migration state must be verified from Render and Neon; last historical evidence is not a current guarantee. Opaque cookie modules and client are implemented in stages but not activated in normal runtime. Do not remove bearer handling before every consumer has been migrated and tested.

## 3. Capability map and critical invariants
Use status terms: implemented in repository; CI-verified at exact commit; gated/integration-only; hosted-verified; accepted for production. Never substitute one for another.
| Module | Current repository capability / limitation | Required invariant |
|---|---|---|
| Accounts | Legacy registration, review and status transitions; gated tenant directory | Pending account cannot sign in; role change/revocation authoritative; administrator safeguards; no self-elevation |
| Vehicle/custody | Legacy register and transactional assignments; tenant scope tested | One active custody relationship; history preserved; no assignment while unsafe/in maintenance |
| Maintenance | Legacy initiation/update/completion/readiness; tenant authorization and reconciliation services | Safety withdrawal independent of money; verified financial approval binds exact request/version; completion distinct from readiness |
| Fuel | Legacy draft proposals; gated tenant approval workflow | Exact amounts and version snapshots; approved budget not proof of expenditure |
| Trips/expenses | Gated real browser lifecycle: plan, submit, Finance decision, dispatch, depart, reimbursement, return, complete | Authorized vehicle/driver; valid transitions; external payment confirmation; duplicate payment prevention; advance settlement UI outstanding |
| Documents | Tenant register, file quarantine/access and HTTP integration | Independent driver vs vehicle owners; no foreign IDs; clean-only download; real scanner, quotas/retention and privacy acceptance pending |
| Communications | Tenant participant-scoped service | Only authorized participants; no substitute for financial or safety approval |
| Driver/Finance legacy views | Preview and unconnected-state UI | Never imply retrieval, approval, payment or submission occurred |
| Reports/IoT/incident workflows | Planned or incomplete | No fake metrics or real-time tracking claims |
For money, use documented decimal strings/PostgreSQL NUMERIC and exact arithmetic; never floating-point financial calculations. Store currency/unit explicitly. Display dates/timezone consistently, preserve actual event ordering; do not invent missing historical dates. Validate resource identifiers, relationships and lifecycle states on the server.

## 4. Backend implementation contract
New feature flow: route -> authenticated request context -> input validation -> role/resource authorization -> module service -> transactional query -> safe response. Keep HTTP concerns out of business logic; shared orchestration only when domain boundaries require it. Server sets actor, organization, ownership, status and authoritative timestamps; reject unknown or forged authority fields. Use parameterized queries; no concatenated untrusted SQL. Explicit field allowlists for request and response; do not expose hashes, session data, unrelated documents or private fields. Bound request length, pagination, upload size, query time, concurrency and retry behavior. Define consistent safe errors (400 invalid input, 401 invalid session, 403 forbidden, 404 absent/foreign where appropriate, 409 conflict, 429 throttled, 503 unavailable); follow existing contract, do not leak stack traces. Never retry a write blindly after uncertain completion; reconcile using an idempotency key/expected state and explicit refresh. Atomic business transitions must lock relevant rows, enforce state/version and commit related writes together or rollback. Test concurrent, duplicate, stale and interrupted requests. Audit sensitive decisions with actor, record, action, time and approved reason, no secret values. GET/HEAD must not change business/authority state; only permitted activity/audit side effects.

## 5. Database and tenant integrity
Authoritative schema: `backend/database/migrations/`. Migration families:
- 0001–0004: baseline, assignment history, maintenance integrity, normalized email identity.
- 0005–0007: organizations/relationships, safety withdrawal.
- 0008–0012: maintenance finance/approval/completion/reconciliation and fuel approval.
- 0013–0016: trip planning/dispatch/execution and expense settlement.
- 0017–0020: document register/quarantine, operational RLS, messages.
- 0021: opaque session storage, with legacy credential-kind compatibility.
Do not edit an applied migration. Append a new numbered migration, review upgradability, checksums, locking, data transformations, constraints, indexing and recovery; test empty and populated databases in isolation. Never auto-backfill organization ownership from names, email or plates. Quarantine unresolved mappings. All tenant queries use trusted org context and scoped keys/foreign keys; RLS defense in depth (22 operational tables in the documented tenant implementation), not a substitute for authorization. No unscoped SQL or broad service-account grants. Dedicated migrator separate from restricted runtime. Use vetted role scripts; runtime NOINHERIT/NOBYPASSRLS and no owner/CREATE authority; read/write roles separated, role context transaction-local and cleaned; scope any audit-write exception narrowly. Credentials from secure environment, never source. Confirm TLS validation. Backup before schema/data change; rehearse restore to a new isolated database, verify counts/totals/checksums and recovery objective. A Git commit does not back up data. Never run destructive tests or migrations against the hosted/customer database. Use approved retention, backup encryption and access policy.

## 6. Authentication and security constitution
All AUTH-01–19 remain mandatory acceptance gates except optional session concurrency cap. The [security acceptance matrix](AUTHENTICATION_SECURITY_ACCEPTANCE_MATRIX.md) is authoritative; this table summarizes the owner-approved target, not claims of active enforcement.
| ID | Required rule |
|---|---|
| 01 | Distinct 32-byte cryptographically random opaque credential, canonical base64url |
| 02 | __Host-fmr_session; Secure, HttpOnly, SameSite=Lax, Path=/, no Domain |
| 03 | SHA-256/HMAC-SHA-256 digest only; no plaintext credential storage/logging; digest not replayable |
| 04 | Server absolute lifetime 8 hours |
| 05 | Exact 10-minute qualifying-activity idle timeout; warning 60s before effective expiry; no heartbeat; no stale timestamp approximation |
| 06 | Current server role every request |
| 07 | Active organization membership and scoped resource authorization each request; foreign 403/404 |
| 08 | Confirmed server revocation; invalid replay 401; cookie clearing; logout-all; cross-tab race tests |
| 09 | Exact configured Origin, Referer fallback only if absent, session-bound CSRF custom header; reject malformed or foreign origin; no GET domain mutation |
| 10 | Password-only min 15 Unicode code points, mandatory MFA min 8; allow >=64, block compromised values, no composition rules/truncation; benchmark Argon2id, legacy bcrypt cost >=10 and safe atomic upgrade |
| 11 | Atomic account/IP limits, bounded progressive cooldown and bcrypt work, generic known/unknown errors, dummy work and statistical timing tests; trusted proxy only |
| 12 | Redact Authorization/Cookie/Set-Cookie/password/CSRF/reset link/digest; keyed session fingerprint only |
| 13 | Rotate on login and security transition; prior credential invalid; password change revoke other sessions; no old-session elevation |
| 14 | Privileged MFA, sensitive-action step-up within 5 min; prefer WebAuthn, no email-only MFA |
| 15 | Digest-only single-use reset, 30 minutes, generic response, revoke all sessions |
| 16 | HTTPS, HSTS, explicit origins, tested restrictive CSP, same-origin browser |
| 17 | Own session inventory and individual revocation; optional cap |
| 18 | Bounded retention cleanup and failure alerts, separate audit retention |
| 19 | Trusted IP/sanitized UA anomalies audited, not hard-binding users to changing network/device values |
Never copy secrets into GitHub, screenshots, prompts, logs, build artifacts or URLs. VITE_* is public build configuration, never a secret. Do not enable new cookie transport until complete consumer inventory, server proof and browser tests pass; no silent bearer fallback. Session UI generation protects against stale responses; server remains authority. Preserve current staging protection and tenant production guard. Treat suspected cross-tenant access/credential leakage as release-blocking incident. Stop exposure, preserve restricted evidence, rotate/revoke affected credentials through approved process, investigate, test repair and notify owner; do not erase audit history. Real scanner must independently validate files; never trust user file name/type or expose quarantined bytes.

## 7. Frontend design and information architecture
Use shared tokens and components (Button, FormField/Input/Select/Textarea, Card, StatCard, StatusBadge, Alert, EmptyState, Dialog, DataTable, DashboardLayout and DashboardNavigation). Do not use random per-feature colors, global CSS overrides, hidden page overflow or artificial sample business counts. Scope feature styles to their module. Use accessible semantic headings, labels, focus states, keyboard and Escape/focus return; live regions announce updates. Never inject untrusted HTML. Design target WCAG 2.2 AA; selected contrast checks >=4.5:1 normal text, >=3:1 necessary control boundaries; full accessibility review remains needed. Workspace body and inputs target 16 CSS px at default settings, supporting user enlargement; normal controls 15px, metadata 14px, fluid headings. Touch controls aim 44 CSS px. Preserve contrast for hover/focus/disabled/selected/semantic states and forced colors.

Every listing must prioritize identity, status, labeled facts and safe actions. Desktop tables should allow comparison; narrow read-oriented registers should reflow without squeezed columns, clipping or broken status words. PR #50 is the proposed shared implementation: preserve one DOM/action and native table associations, paginate 15 by default, actual content-width breakpoints, mobile field labels. Editable fuel comparisons retain contained scroll; do not hide required columns. Verify real long names/email/IDs/amounts, multiword statuses, 0/1/15/16/100+ records and pagination/filter changes. Prefer one or few clear primary actions; destructive actions require explicit confirmation with target and consequences, avoid inline accidental writes. Keep vehicle and driver detail retrieval independent. Never confuse loading, unavailable, empty, filtered-out, success and stale/uncertain writes. Preserve truthful unavailable functionality. Test all roles in legacy and gated tenant modes; mobile 320/390/430, landscape 844x390, tablet 768/1023, desktop 1024/1280/1440, collapsed sidebar, browser zoom, enlarged fonts, keyboard, reduced motion and forced colors. Real Safari/VoiceOver and physical device checks complement Chromium. Capture the actual changed screen (not only overview); inspect screenshots before claim or merge. Do not use screenshots containing real personal data.

## 8. Testing and continuous integration
CI automatically runs on master push, pull request and manual dispatch. It is validation, not deployment. Workflows have read-only repository permissions and synthetic data. Exact candidate SHA and both workflow conclusions must be recorded; also verify merged master run before release. A successful workflow does not prove every scenario or all vulnerabilities were tested.
| Gate | Frontend | Backend |
|---|---|---|
| Reproducibility | npm ci, lockfile | npm ci, lockfile |
| Dependency security | all + runtime audit moderate threshold | audit moderate threshold |
| Static/structure | ESLint | test registration and exact-commit auth inventory |
| Behavior | node:test via Vite SSR, production build | unit, migration, assignment, maintenance, admin, email, opaque sessions, HTTP/auth/tenant, RLS |
| Real browser | responsive.py against synthetic server | tenant_workflow.py with real Express/PostgreSQL restricted roles |
| Evidence | TAP verifier, success marker, required auth/dashboard PNG sets | TAP verifier, database persistence, 36 tenant responsive checks, required PNG set |
Backend provisions PostgreSQL 16 disposable databases and roles, applies versioned schemas, builds tenant frontend, runs full test:all; removes temporary .env. No hosted secrets/data. Frontend uses Chromium fixtures, not actual staging API. Review artifacts within retention.

### Why CI fails and response policy
Classify from failing job/step and exact assertion: product defect, test defect, nondeterministic synchronization, build/lint/dependency, infrastructure. Compare last green and failing commits. Examples PR48: same-section navigation erased data (fix product); keyboard invoker focus precondition (fix test). PR49: shorthand color parsing (normalize equivalent CSS, maintain threshold); old Fleet role line height (fix product); breakpoint test race (wait observable state, not sleep). PR50: row regex rejected added role attributes (fix tag parser while retaining 15-row/privacy/financial assertions). Never disable assertions, skip suites, lower thresholds, edit workflows to hide failures, or repeatedly rerun hoping for green. Test behavior/semantics rather than incidental exact markup; verify exact failure disappears for the correct reason. Add a focused regression for every real defect. CI failures are valuable but test mistakes are avoidable.

### Pre-commit validation and test design
On an authorized local or cloud dev environment with clean branch, run from repo root:
```sh
npm ci --prefix frontend
npm run lint --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm ci --prefix backend
npm test --prefix backend
node backend/scripts/check-test-registration.cjs
```
Run backend test-registration script with backend as working directory if required by its contract; mirror workflow commands exactly. For browser/full integration, provision dedicated test DBs/roles per backend-ci.yml and matching Chrome/ChromeDriver/Python 3; then run npm run test:all --prefix backend and (from frontend/) python3 tests/browser/responsive.py after build. Follow test README/workflow environment requirements; never point scripts at hosted DB. Do not promise local checks when using GitHub web-only; mark preflight unrun, review changed source and affected tests before commit, then use draft CI. Do not download project to office device without authorization. Test happy path, invalid input, denied role/foreign resource, stale/concurrent writes, loading/error/unavailable, recovery and no secrets. For UI, tests should assert accessible role/name, visible geometry, actual state transition and one operation; do not rely on a specific tag's lack of attributes. Check every affected consumer and static rendering fixture. For DB, assert committed state and rollback, not just HTTP 200.

### Latest candidate evidence at preparation
PR50 head 4b0847b: frontend #221 [run 48052358347](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/48052358347), 239/239, zero fails/skips, RESPONSIVE_BROWSER_CHECKS_PASSED; backend #243 [run 48052358380](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/48052358380), complete regression pass, TENANT_RESPONSIVE_CHECKS_VERIFIED 36 and TENANT_BROWSER_DATABASE_VERIFIED. Screenshot artifacts/visual acceptance not reviewed as part of handbook drafting; no merge/deploy claim.

## 9. Git workflow and change control
GitHub is shared source of truth across devices. Before work, fetch remote, check branch, git status and exact HEAD, preserve local untracked files/.env. One active work item, one reviewed scope. Use topic branches, conventional meaningful commits (feat/fix/test/docs/refactor/security), draft PR with goal, baseline, files, risks, tests, expected behavior and rollback. Do not direct-push master or force-push, hard reset, git clean, overwrite a dirty tree or delete unrelated work. Use expected-head compare for merging; confirm no unreviewed intervening commits. Protect master with required checks/review once owner approves and verifies branch settings (not yet confirmed). No secrets in branch/commit/PR. Do not merge because "mostly passed". Distinguish planned, committed, tested, reviewed, merged, deployed, verified, accepted. Keep precise release history, CI links, test counts, unresolved defects, docs changes. If a dependency or security issue interrupts sequence, explain the exception and update roadmap.

## 10. Future feature implementation protocol
Before coding, complete a small design record:
1. Business problem, intended user, current limitation, expected measurable outcome, out-of-scope items.
2. Current state and affected paths/consumers, baseline SHA, relevant ADR and contracts.
3. Role and tenant access matrix; threats, data classification/retention, negative permissions.
4. Lifecycle states/transitions, invariants, actors, idempotency and concurrency; API shape, errors and response allowlists.
5. Schema impact, migration/backfill/rollback plan, indexes, exact financial arithmetic where needed.
6. Desktop/mobile interaction, empty/loading/error/permission states, keyboard/contrast, data labels and independent details. Identify shared components.
7. Tests before or alongside implementation; failure cases and reproducible evidence; no test-only bypass in production.
8. Operational requirements: resource limits, latency target, audit redaction, observability, failure and recovery; agree measured thresholds rather than inventing numbers.
9. One narrow implementation PR; review, CI and actual screenshots; no expansion until accepted. Feature flags fail closed; verify off/on states.
10. Exact release plan, compatible schema/mode, backup/restore, rollback, staging smoke tests, owner approval and handbook/ADR/checklist update.
If uncertain or a contract must change, document ADR with context, considered options, choice, consequences and tests, approve before activation. Preserve backward compatibility or explicitly version contract and migrate consumers.

### Definition of done (mandatory gate checklist)
- [ ] Owner acceptance criteria and authority matrix documented.
- [ ] Scoped code reviewed; no unrelated changes/secret exposure.
- [ ] Unit/integration/API/negative/concurrency tests as applicable; all registered.
- [ ] Shared UI and responsive actual screen inspection, if UI work.
- [ ] Both candidate CI and exact merged master checks green; no missing/skipped required tests.
- [ ] Schema/privilege/mode compatibility and tested recovery confirmed.
- [ ] Exact staged deployment identity and readiness; no unexpected data changes.
- [ ] Hosted synthetic role, access, reload/logout and feature checks recorded.
- [ ] Outstanding issues disclosed; owner signs off; docs and roadmap updated.
A documentation-only change has no runtime deployment requirement; document nonapplicable checks and retain CI.

## 11. Deployment, environments and recovery
Local dev, disposable CI, protected legacy staging, planned isolated tenant staging and future production are distinct environments. Keep credentials, data and configuration separate. No customer personal data until approved privacy/security and isolation gates.
Release procedure: confirm exact master SHA and green push checks; inspect diff from actual deployed SHA (not merely previous master); check Render service/events/auto-deploy setting and current build/start commands; verify DB identity/migration checksums and restore entitlement/readiness with read-only authorized evidence; stop on mismatch; preserve prior known-good SHA and verified backup. For code-only release, retain existing environment, role, build/start/health settings; do not run migrations. Render build historically npm ci --prefix backend && npm ci --include=dev --prefix frontend && npm run build --prefix frontend; start node backend/src/server.js. Verify actual current settings. Do not infer all intervening changes compatible from a UI-only diff. Legacy staging remains default unless separately reviewed tenant cutover. Manual Deploy -> Deploy a specific commit in Render; record SHA, deployment event/time, mode, schema, test owner and results. Confirm /ready HTTP 200 and {"status":"ready"}, sign in through staging gate with authorized synthetic accounts, verify assets, roles, real records/read-only behavior, mobile/Safari, navigation, logout and no inappropriate access. No secrets in evidence. Readiness is not full acceptance.
Rollback: stop affected writes when necessary; redeploy verified prior compatible code only if schema/data compatible; check readiness and workflow. Database restore is separate, requires authorization and rehearsal; reconcile any intervening writes, never silently discard customer data. Record incident timeline, impact, root cause, corrective tests and owner acceptance. Do not bypass production guard to deploy tenant mode; follow dedicated cutover runbook, mapping, restored synthetic database, backup and staged acceptance.

## 12. Reliability, performance and operations
Bound page sizes, query counts, payloads, expensive crypto admission, background jobs, connection pools, timeouts and file storage. Measure p50/p95 latency, errors, CPU, memory, pool saturation, request rates and render performance using synthetic load in isolation before setting service objectives; no unsupported scale claims. Index scoped queries based on actual query plans, avoid N+1 fetches, pagination must cover all authorized records without rendering the entire dataset. No fake totals based on one page. Record useful audit and operational metrics with restricted retention. Separate readiness/liveness and actual business health. Agree backup frequency, RPO/RTO, escalation, alert destination and privacy obligations with owner; current values not confirmed. Ensure versioned release manifests, graceful shutdown, restore rehearsal and incident response before pilot. Review dependency updates and vulnerabilities; no automatic force upgrade without regression review. Preserve licenses and attribution, do not expose proprietary source beyond approved access.

## 13. Roadmap, open gates and handbook maintenance
Current priority: close responsive record-listing candidate and hosted visual acceptance before restarting authentication interface integration. Then continue the engineering master plan: complete opaque session consumer integration and protected routes, abuse prevention/password/audit/recovery/MFA, isolated tenant staging & recovery, complete role vertical slices for vehicle/driver/admin, maintenance, fuel, trips/advance settlement, documents/scanner, communications/reports, measured operational readiness and conditional pilot. Do not start downstream phase simply because a foundation is merged. All 19 AUTH gates require evidence, no production approval. Branch protection, actual staging SHA, current Neon schema, real-device accessibility and backup/restore acceptance are not verified here. No live database changes, deployment or production activation authorized by this handbook.

Every future PR must reference this handbook and relevant ADR/acceptance gate, note any deviations, and update affected documentation. Maintain change history with date, approved decision, exact SHA and evidence; revise this document instead of proliferating conflicting instructions. Owner review this v1.0 before treating newly proposed process rules as policy.

### Change history
| Version | Date | Change |
|---|---|---|
| 1.0 proposed | 2026-12-08 | Consolidate inspected architecture, security requirements, CI lessons, design and implementation/release standards |
