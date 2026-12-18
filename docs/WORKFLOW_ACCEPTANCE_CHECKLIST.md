# Active workflow checklist — 2026-12-18

Current evidence and priorities: [Application consolidation audit](APPLICATION_CONSOLIDATION_AUDIT_2026-12-18.md). Retain the engineering master plan and ADRs for architecture and release gates. The original protected demo is the user acceptance reference, not production.

## Current work item: establish one trustworthy baseline
- [x] Verify master ed07c14ae4c249e5227b86fe984d5348bf63d12a and postmerge CI (658 backend, 263 frontend).
- [x] Confirm original Render release f6383b6574b143f0350ad4a52f8db11b0f5b3fb7 and four hosted migration ledger entries; second Render service absent.
- [x] Identify workspace capability gaps, open PRs, divergent branches, stale documentation and repository visibility.
- [ ] Complete PR 149 exact-head review and CI, including mixed-status directory browser checks.
- [ ] Review schema-4 compatibility, backup/restore and release rollback before any original demo update.
- [ ] Obtain owner decision on superseded PR 148 and remaining isolated Neon project; preserve until disposition agreed.
- [ ] Consolidate PR 123 governance documentation and PR 129 atomic-session work without discarding unique changes.
- [ ] Audit complete tracked file/import graph, dependency use, test registrations, historical migration directories, secrets and repository protection settings.

## Sequential completion gates
- [ ] Login: account/source abuse limits, trusted ingress, bounded crypto/storage, generic 429 feedback, restart and outage behavior.
- [ ] Session: cookie/CSRF migration, revocation, recovery and privileged MFA qualification.
- [ ] Administrator: one employee snapshot, all statuses, protected lifecycle, details, filters, responsive acceptance.
- [ ] Fleet: vehicle and driver records, custody, maintenance, unsafe vehicle policy.
- [ ] Driver: persisted assigned work, trip actions, expenses, inspections/incidents and own records.
- [ ] Finance: persisted independent approvals, expenses/advances, settlement, reconciliation and reporting.
- [ ] Tenant: provisioning, isolation, onboarding, audit and cutover verification.
- [ ] Documents/messages: real scanning, retention, access, delivery and reporting.
- [ ] Operational readiness: monitoring, recovery, privacy, performance, security review and owner acceptance.
- [ ] Explicit production release authorization (B5 NO-GO until then).

A green CI run is not hosted acceptance. Never put passwords, tokens, connection strings or personal records in evidence. Preserve all mandatory negative controls and existing regression suites. No production changes, hosted migrations, data deletion or additional expenditure authorized by this checklist.

## Historical checklist (2026-12-03; retained for context)
Historical source of truth at that checkpoint: ENGINEERING_MASTER_PLAN.md.
- [x] Verify master 34686c8 exact commit and postmerge CI 47099425058/47099424969 (246/246 backend, real Chromium DB verification).
- [x] Inventory repository paths and inspect App routing, session/token handling, tenant transaction/runtime guard, role navigation, browser workflow, HTTP headers and server entry.
- [x] PR 23 merged 430ac2d (security release-gate documentation).
- [ ] Verify postmerge CI for latest documentation commit.
- [ ] Confirm actual Render deployed SHA from Events and readiness response; record no secrets.
- [ ] Confirm hosted Neon migration history and database target with read-only evidence.
- [ ] Record existing live legacy dashboard behavior with synthetic read-only checks.
- [ ] Agree isolated tenant staging architecture, no production guard bypass.
- [ ] Accept baseline and move to session security ADR; do not start new product features.
- [ ] Browser cookie session and CSRF/XSS protections verified.
- [ ] Login abuse rate/concurrency/shared state and recovery verified.
- [ ] Isolated hosted database backup/restore and migration/role rehearsal verified.
- [ ] Vehicle/driver/admin workflow accepted on hosted staging.
- [ ] Maintenance workflow accepted on hosted staging.
- [ ] Fuel workflow accepted on hosted staging.
- [ ] Trip advance and reimbursement workflow accepted on hosted staging.
- [ ] Document lifecycle, actual scanner, retention and access accepted.
- [ ] Communications, inspections/incidents and reporting accepted.
- [ ] Load, security review, monitoring, restore and cutover accepted.
- [ ] Customer pilot acceptance and authorized release.

A green CI run is not hosted acceptance. Use exact release identity and synthetic records. No passwords, session tokens, connection strings, personal documents or sensitive screenshots in evidence.

