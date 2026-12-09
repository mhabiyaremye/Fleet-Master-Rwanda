# DBT-03B2A — Real PostgreSQL pool lifecycle
Base: 6331a26f27794aa0a4182fd29a804770e751e6ea, ACC-01 verified post-merge 632 tests and four mutation gates. See [ACC-01 review](ACC_01_ACCOUNT_LIFECYCLE.md).

## Scope
No runtime code, credentials, grants, migrations or cloud resources changed. Existing test adapter accepts an injected monotonic test clock only for pool idle accounting; actual pg Pool, clients, PostgreSQL statements and transaction-runner deadlines remain real. Existing disposable two-database service, role caps and fixture data retained.

## New mandatory tests
1. Sequential runner executions across A/B reuse their respective backend PIDs, never share a pool or PID, retain two pools, zero outstanding leases and actual idle transaction-free backend state. Existing runner validates empty pre-bind and post-commit scope.
2. At 999ms idle age A remains open; at 1000ms A's idle pool closes, manager releases capacity, driver count zero and PostgreSQL no longer reports the old backend. B has a younger idle age and retains its backend. A reconnects through a new pool/backend; B reuses its original. Tenant tracking remains intact.
3. Explicit stop drains idle pools, closes both actual backends, and denies further transaction admissions without new writes or pool creation. Tests restore synthetic probes in finally. Bounded polling verifies actual server state; no fixed wall-clock sleep as proof of eviction. No claim of active-lease draining, real secret rotation or outage recovery in this increment.

Expected 392 backend +243 frontend =635 regression tests, all four existing ACL mutation controls. Exact-head CI, independent log review, merge and post-merge verification required. No local execution claimed.

## Remaining DBT-03B2 gates
Active-lease drainage and credential generation rotation; concurrent authoritative membership revocation (conflicting UPDATE witness and correct ordering); read-only authorization without weakening locking; organization lifecycle fencing; network/outage isolation; driver timeout/cancellation/cleanup; uncertain commit reconciliation. Do not promote a catalog table lock observation to proof of row-level revocation serialization. Control plane still synthetic, no new authority privileges. Revocation fixture change not included; design and authorization boundary need separate review. No production or cloud readiness claim.
Rollback: revert isolated test/documentation PR.
