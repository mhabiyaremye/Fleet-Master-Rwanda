# DBT-G2-01 — Exact generation boundaries

## Verified entry
Group 1 is closed within its scoped disposable test environment. PR72 exact master 03a217971e89879940c912c5cb2fec477d896a03; rollback reference for this increment. Previous verified master 43ca8ee9b845412423f6b37a65176747d6f7d467. Backend CI #319 (48308729256) 405/405 in 13 suites; Frontend CI #298 (48308729030) 243/243. Total 648; six mandatory mutation controls, zero fail/skip/cancel/todo and dependency audit findings. Independently inspected exact master job logs.

## Scope
The existing route validator accepts canonical positive decimal strings up to signed PostgreSQL bigint maximum; the pool manager already uses BigInt for its local high-water mark. No runtime source change is needed for this increment. The tests use only synthetic pool objects and authority/registry descriptors; no database credentials or cloud configuration are changed.

## Acceptance
Two additional mandatory unit tests: forward transitions 9 to 10, 99 to 100, 9007199254740991 to 9007199254740992 to 9007199254740993, and 9223372036854775806 to 9223372036854775807. Require distinct new pool, old closure, stale denial, exact same-generation reuse, conflicting reference/endpoint/locator denial, peer reuse, zero outstanding leases, and retained local fence after all pools are evicted. Reject noncanonical decimal strings, unsafe number inputs, out-of-range strings and non-string values before pool admission. Accept signed bigint maximum. CI-only targeted negative control temporarily replaces BigInt conversion with Number, requires exact DBT_GENERATION_ORDER_VIOLATION assertion, restores byte-identical source and requires passing baseline again.

Expected 407 backend +243 frontend =650 tests, seven mandatory mutation gates. Exact candidate CI, review, explicit merge and exact post-merge CI required. No local execution claimed.

## Remaining limitations
This is numerical ordering and process-local fencing only. It does not establish fresh registry admission, durable monotonic state, restart or distributed fencing. G2-02 and G2-03 remain separate design/verification gates. No password rotation, privilege changes, production route changes, cloud work or deployment. The broader roadmap remains DBT-04 independent cloud pilot, DBT-05 Administrator-first vertical slice, DBT-06 reconciliation/cutover, then Fleet Manager, Driver and Finance workflows. Rollback through a reviewed revert PR.
