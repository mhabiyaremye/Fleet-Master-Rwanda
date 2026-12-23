# Fleet Master Rwanda — Development roadmap

**Original engineering checkpoint:** 25 November 2026, `aef6108` on `master`.
**Product roadmap:** owner-provided nine-phase sequence, restated 23 December 2026.
**Delivery objective:** controlled initial customer rollout around January 2027,
subject to acceptance gates; not a guaranteed release date.

The sequence below supersedes the original proposed phase numbering.
Historical findings, ADRs, CI evidence and security gates remain authoritative
for their specific scope. See [ENGINEERING_REVIEW.md](ENGINEERING_REVIEW.md),
[ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md) and
[AUTHENTICATION_SECURITY_ACCEPTANCE_MATRIX.md](AUTHENTICATION_SECURITY_ACCEPTANCE_MATRIX.md).

## Delivery sequence and exit conditions

| Phase | Scope | Exit condition | State |
|---|---|---|---|
| 0 — Project consolidation and governance | Definitive product scope, architecture, repository inventory, documentation and release strategy | Approved engineering baseline | Open: reconcile current documents and obtain baseline approval |
| 1 — Authentication and account security | Login restrictions, registration, password recovery, secure sessions, MFA, logout and authorization | Secure and functional authentication | Active: immediate engineering priority; C5/C6 and release gates remain |
| 2 — Administrator workspace | Employee directory, account statistics, approval, rejection, deactivation, reactivation and audit history | Complete employee administration | Existing components awaiting integrated acceptance; not phase-approved |
| 3 — Fleet Manager workspace | Vehicles, drivers, assignments, trips, maintenance, fuel planning and operational records | Complete fleet operations | Existing components awaiting integrated acceptance; not phase-approved |
| 4 — Driver workspace | Assigned vehicles, trips, inspections, incidents, expenses, documents and communications | Connected driver operations | Not phase-approved |
| 5 — Finance Manager workspace | Budget requests, financial approvals, expenses, payments, reconciliation and financial reporting | Complete financial oversight | Not phase-approved |
| 6 — System integration and multi-tenancy | Organization provisioning, isolation, role boundaries and cross-workspace workflows | Integrated multi-organization product | Not phase-approved; shared logical isolation is not independent database isolation |
| 7 — Quality assurance and operational readiness | Security review, performance, database recovery, migration rehearsal, usability and reliability | Qualified release candidate | Not phase-approved |
| 8 — Deployment and customer acceptance | Controlled release, hosted verification, customer acceptance, monitoring and support documentation | Approved customer-ready application | Not authorized |

A phase may reuse pre-existing functionality, but neither unit tests nor an
isolated candidate's passing CI constitutes exit approval. Cross-workspace
consumer conversions within Phase 1 are security work, not premature completion
of Phases 2–6. Record an evidence-backed exit decision before moving the
implementation priority forward.

## Phase 1 — active closure checklist

- [ ] Reconcile the authentication consumer inventory against current
  routes, direct service/definer consumers and browser clients.
- [ ] Qualify privileged authentication assurance enforcement (ADM-06D.2C.5)
  including actual browser assertion to application consumer, password-only
  denial, recovery, rotation, logout, role/organization changes and negative
  paths. Synthetic proof fixtures do not substitute for browser acceptance.
- [ ] Complete protected-route conversion without unsafe legacy fallback,
  privilege expansion or weakening tenant isolation. Classify locking reads
  and audited document access explicitly.
- [ ] Verify registration, password recovery, session-wide revocation,
  shared admission, secure cookie/CSRF, and step-up against the agreed
  applicable acceptance matrix. Dormant components are not customer-ready.
- [ ] Complete C6 exact-head security review and independently verify all
  required CI jobs, regressions, negative controls and acceptance markers.
- [ ] Obtain explicit phase-exit approval and document any unresolved gates.

Starting confirmed qualification for the current C5 work:
`ef707bde6e2ce6b9c6bd5aaa2c72ed40baa5c512` on draft PR #151, Backend CI
51318958973 and Frontend CI 51318958971, 938 regression tests, 53 mandatory
negative-control executions, 27 C4 and 20 C5 distinct verified markers,
36 tenant responsive checks. Later exact-head evidence is recorded in the
PR and [ADM_06D2C5_ASSURANCE_ENFORCEMENT.md](ADM_06D2C5_ASSURANCE_ENFORCEMENT.md).
This is a disposable integration baseline, not a release qualification.

## Engineering workflow

- GitHub is the shared source between devices. Use the current focused
  development PR, verify the exact parent/head, and avoid redundant branches
  or speculative restructuring. Never allow unconfirmed merge or deployment.
- Inspect status, synchronize, define business invariants, implement in
  cohesive changes, and run targeted plus mandatory regression tests.
  Preserve existing test suites and negative controls; examine detailed logs
  rather than only workflow status. Keep meaningful commit messages.
- Preserve applied migration checksums. For new schema changes, use versioned
  SQL, preflight, empty and populated upgrade, and recovery verification.
  Never commit .env or access tokens. Use synthetic identities and disposable
  databases for destructive or security tests.
- Keep approved runtime privileges and tenant isolation intact. Re-run
  dependency audits on changes and before release. Do not claim security
  coverage or production readiness from CI alone.
- B5 remains NO-GO; no hosted deployment, live activation, hosted migrations,
  general runtime permission widening, or additional expenditure. Release
  requires a separate explicit authorization and applicable completed gates.

## Release gates (all applicable gates required)

| Gate | Required evidence | Status |
|---|---|---|
| Customer isolation | Approved model and tested access boundaries | Open |
| Account security | Real endpoint tests, revocation, secure bootstrap, recovery and rate limits | Open |
| Fleet integrity | Assignment/maintenance/custody invariants and actor audit verified | Partial: core services tested |
| Financial workflow | Accurate calculations and controlled financial decisions if in rollout scope | Open |
| Automated regression | All mandatory suites execute and pass; new changes covered | Partial: baseline 74/74 local, CI green |
| Frontend | Critical browser workflows and build verified | Open |
| Database deployment | Staging upgrade and restoration demonstrated | Open |
| Operational security | Secrets, TLS, least privilege, monitoring, incident response | Open |
| Customer acceptance | Documented acceptance against agreed pilot scope | Open |

If a feature is excluded from the pilot, it must be disabled or inaccessible rather than presented as production-ready. Track known residual risks and explicit acceptance decisions. Re-evaluate January 2027 after Phase 1 and operational readiness verification.

## Historical engineering baseline

The original 25 November 2026 roadmap recorded 74 established tests,
dependency remediation, the native watch verification task and pending
deployment/architecture decisions. The previous proposed sequence grouped
architecture, shared foundations and authentication separately; those items
are now governed by Phases 0 and 1 above. No historical finding or open
release gate is removed by renumbering.
