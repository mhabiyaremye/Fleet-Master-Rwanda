# G3-04A.2 — Inert PID-reuse and action-boundary candidate

Owner authorization 2026-12-11, exact verified master 1c1aefaeb8626e5cdaf5b0e34b2b716777adda30 (Backend push run 48729213147, Frontend 48729213181; 450+243 tests, 19 negative controls). Inert tests, read-only disposable observations, and mutations only. No cancellation, forced termination, elevated privileges, deployment, hosted environment changes, expenditure, or merge without separate review and authorization.

## Contract and test traceability

| Requirement | Mandatory test |
| --- | --- |
| Reused PID rejected at model boundary | A2 reused PID at boundary denies |
| PID-only external action remains blocked even with matching evidence | A2 unresolved forced boundary denies |
| One owner per inert coordinator, no arbitrary replacement | A2 competing owner denies |
| Missing modeled cancellation receipt rejects escalation | A2 escalation order denies |
| Only owned object, fenced and settled, one-use voluntary closure intent | A2 inert voluntary closure requires fence settlement and owned object |
| Wrong identity, epoch, database, tenant, generation, operation, tag and missing evidence deny | A2 exact evidence cannot substitute a peer epoch tag generation or operation |
| Earlier stale observation cannot be repaired by a later match | A2 old evidence denies even when later observation matches |
| Real read-only SQL matching exact PID/start/database/OID/login/tag/epoch/endpoint and server-side observation timestamp | A2 real disposable single statement identity matching is read only |

Four isolated inert mutation controls (PID, RACE, OWNER, ORDER) must fail with exact assertion markers DBT_A2_PID_REUSE_VIOLATION, DBT_A2_UNPROVEN_BOUNDARY_VIOLATION, DBT_A2_SINGLE_OWNER_VIOLATION, DBT_A2_ESCALATION_ORDER_VIOLATION respectively; restore byte-for-byte and rerun corresponding baseline and full suite. No DB configuration passed to mutant runs; no driver or action callback in the model. Baseline target 458 backend + 243 frontend = 701 tests and 23 controls; not a verified count until exact-head logs inspected.

The single-owner rule is local to one coordinator; independent instances can coexist. There is no distributed fencing, authenticated durable ownership registry or actual pool checkout integration. Model evidence, fencing, settlement and cancellation receipts are trusted synthetic inputs, not runtime authority. The returned inert intent is not a close call or permission. No actual closure experiment is performed beyond routine fixture cleanup. The escalation-order mutation only proves the modeled reason classification, not real cancellation-before-termination. PostgreSQL 16 PID-only signaling has a residual identity race even in a single statement. The real SELECT is evidence only, with a server observation timestamp, not an atomic action, actual PID reuse experiment, or proof of freshness at a later action. Bounded independent polling, authenticated server epoch/cluster authority, replacement-role independent observation, durable B09 operation integration, uncertain real COMMIT interruption, authorization and actual physical closure confirmation remain open. No production claim.

## Retained limits
All G3-04A and B09 limitations remain unchanged: shared cluster logical isolation; disposable synthetic CI only; no real outage, operational/provider restore, production PITR or verified operational RPO/RTO; independent production witness backup lineage and administrative/recovery boundaries outstanding; CI witness shares host, simultaneous rollback can evade agreement, receipt provenance not independently authenticated. Real network/commit interruption, durable global authority, revoked-actor reconciliation, secret-manager withdrawal, aggregate quotas, provider TLS/behavior, retention and customer-facing migration remain open. Separately approve independent production witness and real restore drill alongside first client, before customer data. No spending or subsequent implementation authorization. Exact candidate review and separate merge decision required.
