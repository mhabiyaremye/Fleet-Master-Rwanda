# DBT Group 2 — Acceptance and closure record
Date: 2026-12-10. Status: technical acceptance complete for disposable CI scope; production prerequisites remain open. This documentation-only change does not authorize credential changes or hosted provisioning.

## Exact verified baseline
- Reviewed PR79 head: 30bc85a17260c7138d4e518e34b8cb50fa86b815.
- Candidate Backend #338 (48498804761) and Frontend #317 (48498804811): independently inspected, successful.
- Merged master: 2bbb491656a547422918e9e30986a3da93e3f229.
- Post-merge Backend #339 (48499979146): 424/424 across 14 suites.
- Post-merge Frontend #318 (48499979231): 243/243.
- Aggregate 667/667, zero failure/cancellation/skip/todo, ten mandatory mutation controls, successful physical recovery drill, zero dependency audit findings. All job steps successful, logs independently inspected.
- Previous verified master/rollback reference: b5e40506958f81a7718acfdde4f4c389fdc3f40a. Rollback via reviewed revert PR, not a destructive reset.

## Acceptance matrix
| Gate | Evidence | Result |
| --- | --- | --- |
| G2-01 | PR73, DBT_G2_01_GENERATION_BOUNDARIES.md: exact BigInt ordering across 9/10, 99/100, safe integer and signed bigint limits; lower/equal conflicting bindings rejected, local floor survives eviction | Pass |
| G2-02 | PR74, DBT_G2_02_REGISTRY_ADMISSION.md: fresh registry before lease and after asynchronous pool creation; mismatch/unavailable/timeout deny | Pass |
| G2-03AB | PR75, DBT_G2_03AB_REPLICA_RESTART.md: independent managers and simulated cold restart reject obsolete binding | Pass |
| G2-03C1 | PR76, DBT_G2_03C1_PERSISTENT_REGISTRY.md: durable exact successor CAS, restricted roles, concurrency and precision | Pass |
| G2-03C2 | PR77, DBT_G2_03C2_PERSISTENT_READER.md: strict reader, bounded pending transports, real independent runners, registry exhaustion fails closed, recovery and peer isolation | Pass |
| G2-03D1 | PR78, DBT_G2_03D1_RECOVERY_AUTHORITY.md: separately provisioned witness, full binding equality, interrupted publication denial, exact catch-up, obsolete grant denial and physical old pool closure | Pass |
| G2-03D2 | PR79, DBT_G2_03D2_PHYSICAL_RECOVERY.md: actual PostgreSQL restart, obsolete logical archive restored to scratch DB, cold runner rejects stale admission and descriptor without writes or pools; peer remains usable; forward recovery | Pass |

## Mandatory controls
All ten exact markers in post-merge Backend #339:
- DBT_PUBLIC_CONNECT_NEGATIVE_CONTROL_VERIFIED fmr_dbt_a_test
- DBT_PUBLIC_SCHEMA_NEGATIVE_CONTROL_VERIFIED fmr_dbt_a_test
- DBT_PUBLIC_CONNECT_NEGATIVE_CONTROL_VERIFIED fmr_dbt_b_test
- DBT_PUBLIC_SCHEMA_NEGATIVE_CONTROL_VERIFIED fmr_dbt_b_test
- DBT_ACTIVE_LEASE_NEGATIVE_CONTROL_VERIFIED
- DBT_DRAIN_DEADLINE_NEGATIVE_CONTROL_VERIFIED
- DBT_GENERATION_ORDER_NEGATIVE_CONTROL_VERIFIED
- DBT_REGISTRY_RECHECK_NEGATIVE_CONTROL_VERIFIED
- DBT_REGISTRY_MONOTONIC_NEGATIVE_CONTROL_VERIFIED
- DBT_RECOVERY_GENERATION_NEGATIVE_CONTROL_VERIFIED

## Physical recovery evidence and correction
Initial PR79 candidate backend #336 failed both subsequent application connection tests with ECONNREFUSED after internal PostgreSQL readiness and archive restoration succeeded. Corrected candidate #338 and exact master #339 both record DBT_RESTART_HOST_PORT before=32769 after=32771, DBT_RESTART_AUTHENTICATED_HOST_READY, DBT_POSTGRES_RESTART_VERIFIED, DBT_OBSOLETE_ARCHIVE_RESTORED and DBT_PHYSICAL_RECOVERY_VERIFIED. Dynamic port remapping reproduced; authenticated readiness now required, no bypass or relaxation of admission. Both new physical tests passed: current cold runner after real restart; obsolete scratch archive denies cold admission then reconciles forward without changing witness. Drill verifies two tests exactly before appending to mandatory suite results. The witness retains generation 12 while restored scratch registry initially holds 11. Current source registry is never overwritten.

## Recovery policy and remaining production boundaries
Fail closed on missing, unavailable, suspended, stale or inconsistent bindings. No cached fallback or automatic repair. Witness-first serialized publication is proposed; reconcile an interrupted operation only against exact independently retained authorized intent, never decrement or blindly promote a divergent registry. Test evidence covers graceful service restart, logical scratch restore, real restricted synthetic transactions, not host crash, provider failover, PITR, in-place restoration or tenant operational data restore. Independent CI containers on one runner are not independent production recovery domains; simultaneous rollback of both authorities is not detected by equality alone. Sequential reads are not a distributed atomic snapshot. Per-reader limits are not global replica admission limits. Trusted primary transport, independent retention/admin domains, privileged recovery, durable intent/outcome ledger, multi-store writer serialization, monitoring, migration/version compatibility, TLS, RPO/RTO, cloud quotas and production access review remain required. Existing fixture credential values were unchanged; no actual password rotation, old credential authentication rejection or forced session termination was demonstrated. No customer data, production infrastructure or deployed application changed. DBT-03 is not fully closed.

## Group 3 entry gates (not implementation authorization)
Reference DBT_03B2B_ACTIVE_LEASES_AND_ROTATION.md and CLOUD_DATABASE_PER_TENANT_ADR.md. Begin with a bounded design and isolated synthetic fixture plan; obtain explicit approval before actual credential changes. A PostgreSQL role has one password verifier; do not claim overlapping passwords. Prefer separately reviewed overlapping least-privilege login identities or supported provider dual credentials, establish same intended tenant binding and capacity isolation before withdrawal. Verify new authentication and transaction, then independently prove old credential rejected for new authentication; physical pool closure alone is insufficient. Existing authenticated connections may survive password change. Before any controlled old-session termination, establish B09 durable operation ID and outcome reconciliation; never blindly retry an unknown commit. Termination is separately approved and restricted to verified old-generation identities; no ambiguous or peer session termination. Graceful drain, quarantine and accounting remain mandatory. No live credentials or cloud provisioning without separately approved scope. One increment at a time; exact-head CI, independent logs, review, documentation, explicit merge, exact-master verification. Group 3 must not begin until this closure record is reviewed and merged.
