# Active workflow checklist — 2026-12-03

> **23 December 2026 controlling product sequence:** See the [owner-supplied Phases 0–8 roadmap and exact-head evidence](REPOSITORY_GOVERNANCE.md#owner-supplied-product-roadmap--phases-08). Current checklist: Phase 0 governance remains open; Phase 1 C4 latest candidate CI verified, exact-head review and subsequent C5/C6 acceptance pending; Phase 2 queued; Phases 3–8 not active. The dated checklist below is historical and must not be used as current completion status. B5 NO-GO; no release authorization.

Current source of truth for phase order: REPOSITORY_GOVERNANCE.md; ENGINEERING_MASTER_PLAN.md preserves detailed engineering requirements. One active implementation phase; check only with exact evidence.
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
