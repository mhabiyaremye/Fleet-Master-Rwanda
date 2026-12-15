# ADM-06D.2B.2 enrollment lifecycle (SEC-03)

Scope: disposable PostgreSQL and synthetic subjects only. No live route, recovery, credential replacement, deployment or migration.

The independent issuer may explicitly remove one expired bootstrap using the exact session digest, version and old grant digest. The account is locked first, then the live privileged context is revalidated. Either grant or consumed challenge expiry qualifies; no active bootstrap is silently replaced. An existing credential prevents cleanup and issuance. Fresh issuance is a separate trusted action and requires a previously unused grant digest. Delayed cleanup cannot remove a fresh grant. Session invalidation and existing generation fences remain authoritative.

Cleanup has a single-row scope, not a scan or background job. Callers in disposable CI use bounded PostgreSQL lock and statement timeouts; there is no production network deadline or worker. A failed or uncertain cleanup is not authorization to reuse an old grant. Stale authority without expiry remains fail closed; reauthorization may require session invalidation or expiry. No automatic grant replacement is provided.

Grant digest tombstones and enrollment outcome receipts remain private for the disposable database lifetime. Cleanup never deletes either. Reconciliation only accepts a matching receipt within two minutes and current authority; absence is unknown, not rollback. There is no secret recovery, raw grant retention, bulk pruning or receipt export. Database destruction at the end of CI is not a production retention policy.

Before any production activation: define authenticated recovery and independent approvals, credential revocation/replacement policy, durable auditing, backup/restore replay fencing, data minimization and retention schedule with bounded storage, safe pruning and reconciliation across restarts, and network/transaction deadlines. No production retention or recovery decision is authorized by this fixture. B5 NO-GO and all existing release gates remain unchanged.
