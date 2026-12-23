# REPO-01 — Repository governance and release readiness

> **Current governance checkpoint — 23 December 2026:** The owner has specified the nine-phase product roadmap below. It governs implementation priority and exit criteria; previous milestone sequences and exact-head evidence remain historical engineering detail, not alternative product phase numbers. No phase is accepted by a green CI run alone. The Phase 0 approval record remains outstanding; finish its governance/reconciliation work without opening an unrelated feature track. Phase 1 is the owner's immediate implementation priority.

## Owner-supplied product roadmap — Phases 0–8

| Phase | Workspace / goal | Scope | Exit condition | Current disposition |
|---|---|---|---|---|
| 0 | Project consolidation and governance | Establish the definitive product scope, architecture, repository inventory, documentation and release strategy. | Approved engineering baseline | Governance in progress; baseline sign-off not recorded. PR #123 is the only governance draft. |
| 1 | Authentication and account security | Login restrictions, registration, password recovery, secure sessions, MFA, logout and authorization. | Secure and functional authentication | ACTIVE — C4 exact-head disposable CI passed; C4 review, C5 privileged assurance/consumer enforcement, integrated C6 review and remaining authentication acceptance must be completed. |
| 2 | Administrator workspace | Employee directory, account statistics, approval, rejection, deactivation, reactivation and audit history. | Complete employee administration | QUEUED — existing CI evidence and PR #149 preserved; reopen for implementation only after Phase 1 acceptance. |
| 3 | Fleet Manager workspace | Vehicles, drivers, assignments, trips, maintenance, fuel planning and operational records. | Complete fleet operations | QUEUED — reconcile existing partial integration and role-specific browser/DB evidence after Phase 2. |
| 4 | Driver workspace | Assigned vehicles, trips, inspections, incidents, expenses, documents and communications. | Connected driver operations | QUEUED — validate complete connected workflows after Phase 3. |
| 5 | Finance Manager workspace | Budget requests, financial approvals, expenses, payments, reconciliation and financial reporting. | Complete financial oversight | QUEUED — payments are records of independently executed payments, not money-transfer initiation; retain maker/checker controls. |
| 6 | System integration and multi-tenancy | Organization provisioning, isolation, role boundaries and cross-workspace workflows. | Integrated multi-organization product | QUEUED — existing tenant isolation remains mandatory in all earlier work, no deferral of invariants or production isolation changes. |
| 7 | Quality assurance and operational readiness | Security review, performance, database recovery, migration rehearsal, usability and reliability. | Qualified release candidate | BLOCKED pending earlier exits and independent operational/security evidence. Quality checks remain mandatory in every phase. |
| 8 | Deployment and customer acceptance | Controlled release, hosted verification, customer acceptance, monitoring and support documentation. | Approved customer-ready application | HELD — PR #148 is a preserved draft; no hosted release, migration, customer activation or expenditure authorized. |

### Execution rules

- One active product implementation phase at a time. Phase 0 governance is cross-cutting; do not create separate feature branches merely to update status.
- Before moving to the next phase, reconcile existing work against its exit condition, complete missing positive/negative real PostgreSQL and Chromium evidence, review exact head, obtain owner merge authorization where required, and verify postmerge CI. Record limitations and any unresolved release gate.
- Keep existing meaningful in-progress branches; do not merge a queued or held later-phase PR, deploy it, or create a parallel replacement branch. Re-evaluate their bases at phase entry. Do not cherry-pick unrelated work into the current security candidate.
- Preserve historical engineering ADRs, acceptance specifications, applied migration checksums, prior tests, 53 mandatory negative controls, tenant isolation, runtime permissions, and B5 NO-GO. Security and quality invariants apply in all phases, even before the integrated Phase 6/7 gates.
- Conditional target dates are planning estimates only; no release or hosted readiness is inferred from an accepted disposable checkpoint.

### Current verified engineering baseline (read-only inventory)

- Canonical master `4cf216f7e83ef1e559caff8df52593b4176c0c2f`: [Backend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/50989548308) and [Frontend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/50989548256) passed. Raw summaries: 658 backend + 266 frontend = 924 passing tests, no failed/cancelled/skipped/TODO, 53 mandatory negative-control executions.
- Phase 1 C4 candidate `ff0b8e5848bc5631d0bb02183a9228bf65d8d69c`, PR #129: [Backend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/51257885387) and [Frontend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/51257885338) passed. Raw summaries: 672 backend + 266 frontend = 938 passing tests, 53 mandatory negative-control executions, 26 distinct C4 markers including runtime routine-drift denial and rotation/process-loss. Disposable verification only, no merge or Phase 1 closure inferred.
- Exact-tip branch [inventory](REPOSITORY_BRANCH_INVENTORY.md) has seven remote branches, four open PRs and zero current ancestry-based deletion candidates. PRs #149 (Phase 2) and #148 (Phase 8) were returned to draft with their head SHAs unchanged. The two old divergent branches have unique commits and differing/absent blobs; retain until separately reviewed.
- GitHub branch listing reports master `protected=false` and ruleset listing returned no entries. Detailed branch-protection endpoint returned 403; full protection policy remains unverified. Owner review of PR-only changes, appropriate CI requirements, force-push/deletion restrictions and eligible merged-head deletion is needed before settings changes.
- This governance draft is divergent from master and must be reconciled without losing its historical evidence after the active C4 checkpoint; it is not a merge-ready base or an approved release baseline.

## Historical REPO-01 checkpoint — 15 December 2026

All dated evidence, inventory and procedures below are preserved for traceability. The historic exact-tip deletion manifest is not a current cleanup authorization. Apply only the 23 December roadmap and live branch disposition for current priority; the earlier technical sequence remains useful for requirements and traceability.

Date: 2026-12-15. Proposed operational SOPs for owner review. Baseline: b5bf022a8ef3ea6cb64cd0c0eddbcd280c8f61ce. This checkpoint updates progress interpretation; historical ADRs and acceptance evidence remain intact. No live release approval.

## Product objective
Deliver secure, maintainable multi-organization fleet operations for vehicle custody, drivers, maintenance, fuel, trips, independent financial approvals, documents and communications. Modular monolith first; no GPS/IoT, payroll or payment initiation expansion in the first pilot without separate scope approval. January 2027 pilot is conditional, not a deadline that overrides safety.

## Evidence and current state
- Master: [backend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/49484519966), [frontend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/49484520021). 619 backend + 260 frontend = 879 reconciled regressions; 53 mandatory negative controls; 36 tenant responsive checks. 887 successful executions include eight repeated backend cases.
- PR #122 at b622a70c20dc5e13bfbc5e73b5653336f4661151: qualified SimpleWebAuthn 14.2.0 adoption accepted in disposable CI, not merged at checkpoint. Exact lock digest 694bb17a7cfe0d0b619728a43dee51be5c7bb3c4c12e95afdfd6d31a63baec86. No live MFA.
- Admin directory/details, overview, lifecycle, audit history, admission, opaque sessions/CSRF, recovery, MFA foundations and authority generation verified in CI. Hosted acceptance unknown.
- B09 accepted in disposable CI only; DOR-01 through DOR-03 recorded; DOR-04 pending. B5 NO-GO. Tenant isolation and runtime privileges unchanged.
- Vehicle/assignment/trip workflows have prior integration evidence; maintenance, fuel, documents, communications and role-specific UI require current end-to-end readiness mapping. Do not infer hosted readiness from CI. Real document scanner/privacy, migration/restore, hosted identity and operational controls remain gates.

## Branch audit
Initial inventory: 126 branches; 118 associated with merged PRs, one active (#122), one closed unmerged, six unmatched including master. With the governance branch (#123), 127 names were reconciled: all 118 merged-PR tips plus four unmatched tips are ancestors of master, giving 122 ancestry candidates and five retained branches. See [complete exact-tip inventory](REPOSITORY_BRANCH_INVENTORY.md). PR retrieval covered 120 records. Classification is preliminary, not deletion authorization.
For every candidate record branch name, current tip SHA, merged PR number/head, compare current tip to protected master, open PR/dependency references and disposition. Delete only if current tip is reachable from master (or separately documented equivalent and approved), no active work or dependent PR, and owner-approved exact-tip deletion list. Preserve master and active/recovery branches. Investigate closed-unmerged feat/dbt-g3-04a-session-identity and unmatched codespace-bookish-space-goldfish-v6v5wgxp7qpwhx7vv, dev/codespaces, feat/dbt-03b2a-local-revocation, feat/dbt-g3-03a-durable-outcome, feat/shared-ui-foundations. Never force-push or delete unknown work. Record cleanup evidence. Branch deletion is unavailable in current connector.
Propose automatic head-branch deletion after merged PRs only after settings review and owner approval; exceptions for protected or shared branches. Short-lived branch names dev/, fix/, docs/, test/ with milestone. One active implementation milestone at a time.

## Critical engineering SOPs
1. Change control: issue/acceptance contract, exact master SHA, scope, threat and tenant/role impact, short-lived branch, explicit non-goals.
2. PR: minimal diff, exact head, linked evidence, positive and negative tests, typecheck/lint/build, migration/rollback and docs impact. No self-approval shortcut; independent reviewer where available, explicit owner merge authorization and postmerge CI.
3. Security: no secrets or customer data in Git/logs, least privilege, server authority, tenant isolation, exact dependency pins for qualified security dependencies; audit/signature checks; review mutable action tags and pin immutable SHAs in a separate tested change. No blanket audit fix.
4. Database: additive migrations, checksums, disposable rehearsals, separate migrator, verified backup/restore and rollback; no production writes without explicit release authorization.
5. Documentation: update README for user/developer-visible change, handbook for engineering contract, current checklist for status and evidence, ADR for decisions. Preserve historical snapshots and label superseded statements. No claims beyond evidence.
6. Release: classify preview/integrated/CI-verified/hosted-verified/production-approved; exact deployed SHA and schema, synthetic two-tenant smoke, rollback/restore, monitoring, privacy and explicit approval. Do not bypass production guard.
7. Incident response: contain safely, preserve evidence, redact secrets, identify owner, rollback only via reviewed plan, document cause and preventive action.
8. Onboarding: clean clone, Node 24 and locked installs, synthetic fixtures only, safe local database target, reproducible CI, architecture/role map; verify fresh developer walkthrough before claiming ready.
9. Definition of done: tests and documentation current, acceptance evidence linked, no unresolved blockers hidden, no permission expansion, exact-head review, postmerge evidence and branch disposition recorded.

## Ordered next gates
REPO-01A inventory and exact-tip cleanup plan; REPO-01B documentation reconciliation and developer onboarding; REPO-01C protection/settings and PR checklist review; REPO-01D release readiness matrix and disposable vertical-slice tests; REPO-01E operator-approved isolated hosted synthetic readiness (separate authorization). Complete PR #122 exact-head review/merge and postmerge verification only under explicit applicable authorization; rebase governance docs if needed. Then prioritize safe existing admin/fleet workflows and DOR-04/MFA gaps according to release risk. No new feature milestone until hygiene checkpoint accepted.

Hosted release remains blocked pending exact Render SHA, Neon schema and grants, independent restore and rollback evidence, paired build/mode compatibility, security/privacy and operational readiness. No deployment, migration, spending or activation is authorized by this document.

## Single-run branch cleanup procedure (REPO-01A)

The [guarded local utility](../scripts/repo-hygiene.cjs) replaces repeated connector calls. Node.js, Git and an authenticated GitHub CLI (`gh auth login`, if not already authenticated) are required. Use a fresh clone of the reviewed governance branch; do not switch a developer's dirty working tree. No paid runner or hosted application is needed. The script's syntax and classification self-test passed locally; exact-tip atomic deletion and stale-lease rejection were separately tested against a disposable bare Git repository. The live GitHub execution has not yet been performed.

```bash
node scripts/repo-hygiene.cjs self-test
node scripts/repo-hygiene.cjs audit > branch-audit.json
```

Audit is read-only. It retrieves every branch and open PR page, fetches refs into a temporary bare Git repository, cross-checks API and Git tips, independently checks ancestry, retains explicit exception branches, checks the reported protection flag and open PR head/base references, and compares exact manifest tips. A nonzero exit or any blocked candidate stops cleanup. `live` is a read-only inventory mode without the historical manifest constraint.

Before applying, the repository owner must verify that no candidate branch is used by external deployments, local/shared development, worktrees, automation or unpublished work; review any applicable rulesets and freeze concurrent branch/PR/settings changes. Review the complete report and exact manifest digest; do not apply if the report differs from expectations. Only after explicit approval, run the following with the actual digest printed by the audit:

```bash
node scripts/repo-hygiene.cjs apply <manifest-sha256> I_REVIEWED_EXTERNAL_DEPENDENCIES_AND_APPROVE_EXACT_DELETIONS
```

The angle-bracket placeholder must be replaced with the actual digest before execution. Apply repeats the audit and fresh preflight, rejects moved master or candidate tips, protected or active-PR branches and unapproved candidates, then attempts a single atomic remote ref-deletion push with explicit leases. No non-atomic fallback. The lease option is used only for deletions, never to rewrite a branch. If GitHub rejects the atomic operation, stop and review; do not bypass rules. Read-only checks cannot lock GitHub PR creation, master or rules changes between preflight and push, so the owner must maintain the freeze. Post-operation inventory and master verification are required; if verification fails, inspect actual state before any retry. For future cleanup, use `live` and prepare a new reviewed manifest instead of reusing stale exact tips. The explicit retention list is specific to this checkpoint and may be revised only after resolving the associated work.

Repository owner actions after cleanup: inspect Settings > General > Pull Requests, enable automatic head-branch deletion only when eligible and approved; inspect Settings > Rules > Rulesets or Branches > Branch protection rules, require PR and appropriate CI, block force pushes/deletions of master, and preserve the independent exact-head review policy. No settings have been changed by this PR. Keep master as default; retain short-lived branches only while active or deliberately held. Do not require paid plan features without approval.
