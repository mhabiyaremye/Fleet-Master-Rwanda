# REPO-01 — Repository governance and release readiness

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
