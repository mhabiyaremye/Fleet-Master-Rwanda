# DBT-03B2B4 — Physical closure during logical generation rotation

## Verified entry
PR70 exact master 5d6636cad8f97b41198b0a77874675241bb89208; rollback reference for this increment. Previous verified master 03088d8f84b9222bcf93b28a0399c6ea8f5c40a5. Backend CI #315 (48299054637) 402/402 in 13 suites; Frontend CI #294 (48299054634) 243/243. Total 645; six mutation controls; zero fail/skip/cancel/todo and dependency audit findings. Independently inspected logs, including exact drain deadline assertion and restoration. B2B3 closed.

## Scope
Test-only fixed transition of synthetic registry generation 1 to 2 and reference fixture-{a,b} to fixture-{a,b}-2. Both generations deliberately use the same existing restricted disposable login and database. No password changes, role changes, migration, production route, pool manager implementation or cloud work. Logical rotation and real pool closure, not authentication credential rotation. Shared PostgreSQL cluster proves logical isolation only.

## Mandatory tests
1. No overlap capacity: old idle B backend exists; old single-use grant prepared before transition denies without any observed checkout work. First fresh admission triggers draining and denies until capacity is reclaimed; observe physical old PID disappearance using separate same-role connection. Full A runner retains same PID and commits. Fresh authorized B request commits on distinct backend, no deadline expiry, zero leases. This is new authorized work, not automatic transaction replay.
2. With bounded overlap: A ready, old B holds staged uncommitted write, new B reaches write boundary on a different real backend; independent same-role observer confirms both B sessions in transactions. Stale grant denied before work. A commits on same original backend while both B leases active. Old transaction fails final registry check and rolls back, original B value remains visible; independently observe old PID disappearance and pool capacity reclaim while new B remains active. New B commits after old settlement and A continues. No drain expiry. Barriers and bounded polling, no fixed sleep as ordering evidence.

Expected 404 backend +243 frontend =647 tests; retain all six mandatory mutation gates. No new production guard introduced in this test-only increment. Existing generation checks and drain controls remain mandatory. Candidate and post-merge exact CI required; no local execution claimed.

## Remaining limits
Stale prepared grants are rejected by runner recheck; this does not establish independent registry validation at the pool admission boundary or restart/multi-replica fencing. Rotation after final successful authority check may preserve a confirmed commit; this increment exercises rotation before that check. Actual credential overlap, old password rejection, controlled session termination and uncertain-commit reconciliation are separate future milestones.

Next: real per-role connection quota exhaustion with peer full runner availability and recovery. Rollback through reviewed revert PR if necessary.
