# Fleet Master Rwanda — application consolidation audit

Date: 2026-12-18. Scope: initial whole-product source, infrastructure and documentation assessment; not exhaustive static reachability analysis, penetration test, or full browser acceptance. Owner selected original live demo and removed separate Render acceptance service. No hosted changes made by audit.

## Verified baseline
- master ed07c14ae4c249e5227b86fe984d5348bf63d12a: [backend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/50038533445) 658/658 in 42 suites and [frontend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/50038533424) 263/263, zero fail/cancel/skip/todo in mandatory summaries. 921 combined. Preserve existing mandatory negative controls and responsive coverage.
- Original Render service: [staging](https://fleet-master-rwanda-staging.onrender.com), exact live commit f6383b6574b143f0350ad4a52f8db11b0f5b3fb7, auto-deploy disabled. Master is 570 commits ahead. Neon staging ledger contains four entries; authoritative master migrations 0001–0024. Never infer deployment compatibility from CI.
- Render service listing contains only original staging; separate acceptance service absent. Separate synthetic Neon project still present, not a live application dependency. Preserve pending owner decision.
- PR 149 candidate b1c9e73d03a82c4804cd7933b23e98dc6d2fb0fd: backend run 50243817604 passed, frontend run 50243817594 failed in real Chromium at all-employee navigation assertion. Earlier unit shortcut count defect corrected. Candidate not merged/deployed. This audit revision changes browser assertion to observable rendered heading (mobile drawer closes), revalidation required.
- Repository metadata reports public visibility, default branch master; README declares proprietary ownership. Review visibility/licensing and secret scanning with owner; no visibility or access change performed. Branch protection and full secret history scan not verified.

## Capability register

Evidence levels: live legacy = route or feature exists on original release; integrated candidate = source exists; CI-only = isolated evidence, not hosted; preview = no persisted operational flow. Live legacy does not imply all actions personally accepted.

| Area | Evidence and gap | Completion target |
|---|---|---|
| Authentication | Legacy and tenant login routes do not invoke shared admission; sessionStorage bearer token, recovery placeholder. Shared admission, opaque cookie/CSRF, recovery and WebAuthn exist in CI-gated candidates. | Bounded account/source admission and trusted proxy, 429 UX, session migration, password reset and MFA; reject unsafe startup, verify retry/restart/lockout behavior. |
| Administrator | Legacy lifecycle routes active, old live UI starts Pending; master overview total but lacks All employees. PR149 single snapshot and directory in progress. Tenant membership decision/lifecycle/audit gated. | Verified total and all-status list, role/status filters, actions and authorization; then qualify tenant lifecycle. |
| Onboarding | Global registration in legacy, tenant invitation/acceptance/registration/verification/renewal gated. | Account lifecycle plus safe invitation delivery, expiry/replay and identity checks; no real emails until approved. |
| Fleet/vehicles | Legacy registration, assignment and maintenance linked to APIs; tenant vehicle/custody APIs exist. | Real end-to-end custody, vehicle safety and history, pagination, conflicting action and audit evidence. |
| Driver | Legacy workspace explicitly marks assigned vehicle/trips/documents/inspection/incident/communications as disconnected previews. Tenant trip actions and expense implementation exist. | Persist own assigned vehicle/trips, departure/return, expenses, inspection/incident and documents; no cross-driver access. |
| Finance | Legacy workspace explicitly marks decisions, reconciliation, reports and queues as local previews. Tenant maintenance/fuel/trip budgets and expenses API exists. | Real independent decisions, payment records (not payment initiation), advance settlement and reports with money precision. |
| Maintenance/fuel | Legacy core services active; tenant budget, execution, ready and reconciliation routes exist. | Complete operational + financial vertical slices, role boundaries, safe failure and persistence. |
| Documents/messages | Tenant APIs exist; actual malware scanner, quota/retention, full browser delivery/privacy acceptance pending. | Safe private files, audited access, real screening, storage policy and communications. |
| Tenancy | 22 RLS tables in tenant foundation, separate tenant routing; production guard on master. DB-per-tenant candidates and recovery evidence remain limited. | Provisioning, migrations, grants, isolation, recoverability, safe cutover; no production guard bypass. |
| Operations | No accepted live upgrade/rollback/restore of original schema; readiness not proof of compatibility. | Schema and mode release manifest, rehearsal on disposable data, monitoring, backup/restore, secure deploy and rollback. |

## Repository disposition

7 branches including master. Open PRs: #149 active administrator consolidation; #148 superseded hosted-service approach (preserve evidence, review before closing); #129 disposable atomic session (review 12 unique commits and consolidate safely); #123 governance docs (review 12 unique commits). Other divergent refs: codespace branch (1 ahead/798 behind), feat/dbt-g3-04a-session-identity (6 ahead/316 behind). Counts against master at audit, recheck exact heads before mutation. Never delete unmerged code on age alone.

Confirmed duplication or drift candidates: two legacy/tenant workspace families, separate auth route adapters, old migration directories outside authoritative backend/database/migrations, historical planning docs, four legacy directory reads. Legacy compatibility and CI-only security modules are not automatically dead code. Keep old endpoints until consumer and negative-test review. No applied migration edits or removal. Full import graph, dependency and secret-history audit pending; do not claim repository is completely cleaned.

## Execution order

1. Protect baseline: one canonical live demo, one active implementation PR, exact CI and compatibility evidence, current checklist.
2. Finish administrator snapshot verification; use original schema-4 compatibility rehearsal before deployment.
3. Qualify existing authentication admission architecture instead of enabling CI flags or duplicating a limiter. Evaluate persistent state, trusted ingress, lockouts/DoS, orphan recovery and role separation; then session/recovery/MFA.
4. Resolve workspace gaps sequentially: fleet, driver, finance, reporting. Reuse tenant services only after scope/authority and compatibility verification.
5. Consolidate branches, docs and provably unused code continuously; archive historical decisions and preserve unique work.
6. Release gate: backup and restore rehearsal, qualified migrations, exact deployed SHA, synthetic browser acceptance, isolation and security checks, explicit owner authorization.

Current documents: README entry point; this audit and WORKFLOW_ACCEPTANCE_CHECKLIST for delivery state; ENGINEERING_HANDBOOK and ENGINEERING_MASTER_PLAN for architecture; ADRs and exact CI records for evidence. Older roadmap statuses are historical. Do not introduce competing roadmaps.

B5 NO-GO remains. No production, real customer activation, hosted migration, privilege expansion, resource deletion or extra expenditure is implied by this audit. All release claims must be scoped to the tested environment.
