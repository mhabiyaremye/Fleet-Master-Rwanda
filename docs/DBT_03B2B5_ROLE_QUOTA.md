# DBT-03B2B5 — Disposable connection quota and peer availability

## Verified entry
PR71 exact master 43ca8ee9b845412423f6b37a65176747d6f7d467; rollback reference for this increment. Previous verified master 5d6636cad8f97b41198b0a77874675241bb89208. Backend CI #317 (48302041473) 404/404 in 13 suites; Frontend CI #296 (48302041398) 243/243. Total 647; six mandatory mutation controls; zero fail/skip/cancel/todo and dependency audit findings. Exact post-merge job logs independently inspected. B2B4 closed.

## Acceptance
One bounded integration test using only the existing fixed disposable PostgreSQL fixture. A full authorized runner commits, records its backend, and keeps its pool. B's existing three-connection role quota is occupied by synthetic fixture clients. Observe the actual server role count and unchanged B probe. B runner receives the sanitized route denial and a test-only classification of the actual PostgreSQL capacity error (SQLSTATE 53300), with no observed transaction work, no pending checkout and no outstanding manager lease. A commits using its original backend while B remains at its existing quota. Release one synthetic client, independently observe the available slot, and require a newly authorized B request to commit through the existing empty managed pool. Verify both tenant values, unchanged A backend, zero leases and no additional capacity errors. Release all fixture clients and restore probe values.

The adapter records a fixed classification only when explicitly enabled by this test; it does not change production error handling or expose driver error messages. No connection limits, credentials, privileges, schema, runtime source, deployment or cloud configuration changed. Existing CI guards restrict this to the disposable loopback cluster.

Expected 405 backend +243 frontend =648 tests; preserve six mutation controls. No new runtime guard is introduced. Exact-head CI, independent review, explicit merge and exact post-merge CI required. No local execution claimed.

## Group 1 closure
After successful post-merge verification, the four scoped milestones are closed: cooperative caller cancellation and server statement timeout; bounded drainage/quarantine; physical closure during logical generation rotation; per-role quota recovery and full peer-runner availability. Shared disposable infrastructure demonstrates logical isolation, not independent infrastructure capacity, real network outage isolation or production readiness. Idle socket errors still stop all manager admission; durable unknown-commit reconciliation is outstanding.

Next: Group 2 generation comparison boundaries, fresh registry validation at lease time, and restart/multi-replica fencing. Actual credential rotation remains a separate approval gate. Rollback by reviewed revert PR if needed.
