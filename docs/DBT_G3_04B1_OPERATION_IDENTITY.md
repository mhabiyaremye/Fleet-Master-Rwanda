# G3-04B.1 — B09 checkout and operation identity candidate

Owner authorization 2026-12-11 against verified master 7100b3c1b32cc59afc64cb9aaac997e5135c99e1 (Backend push 48739289894, Frontend 48739289879; 469+243 regression tests and 28 mandatory negative controls). Disposable CI, inert lifecycle tests and mutation controls only. No cancellation, termination, elevated privileges, deployment, hosted changes, expenditure or merge without separate review and authorization.

## Integration and evidence

The existing test-only pg adapter opts into tracking only with durableOutcomes enabled. No application runner, pool manager, HTTP routes, migrations, grants, credentials or timeout defaults changed. At real pool creation it associates a fixture UUID with the resolved route and applies the existing G3-04A tag format; at checkout it creates an opaque fixture checkout object with a fresh UUID. This is a fixture-generated checkout identity, not an internal pool-manager lease identifier. At the actual runDurable invocation the tracker uses the issued route and immutable canonical request already validated by the B09 runner, not the original caller's mutable object. A fixed same-client SELECT obtains exact database/OID, actual login, PID and microsecond backend start, tag, address/port, marker and postmaster epoch. G3-04A tracking binds physical tuple and pool/generation/operation; B1 additionally binds membership, user, role, membership and session versions, action and canonical request digest. The adapter checks binding before the fixed B09 SQL and reobserves it after SQL, retaining its process-local record until normal runner cleanup. Forgetting tracking is not proof of physical closure, commit or release. Current authority and final observation/recheck remain the existing runner's responsibility. No action API or new database signaling call.

The test records only fixture evidence in memory. No raw proof, session version, secret reference or connection data in returned evidence records or CI audit messages. The SHA-256 digest of a low-entropy synthetic delta is a canonical equality aid, not confidentiality, authentication or a general production request digest scheme. Route and receipt inputs are trusted fixture evidence. Tracker records are process-local and bounded; no durable registry, authenticated cluster authority, cross-replica fencing, independent observer for replacement-role quota one, or proof of identity at a destructive action boundary. No actual apply call is exercised by B1: actual runner tests use known committed and missing B09 lookup requests only; lookup retains the existing membership-lock transaction semantics, not a PostgreSQL READ ONLY transaction. No additional elevated grants or privileged queries. Previously verified B09 state is established by the unchanged preceding B09 gate; B1 independently reads the expected existing results through restricted roles, not direct counter/table verification. Actual commit interruption and crash-point integration are deferred.

| Gate | Mandatory test |
| --- | --- |
| Exact operation ID | B1 operation substitution denies |
| Exact actor and versions | B1 actor substitution denies |
| Canonical payload and action | B1 request and action substitution denies |
| Actual physical identity contract | B1 physical identity cannot substitute PID start database or tag |
| Checkout and generation scope | B1 wrong checkout route or generation denies |
| Duplicate ownership and late receipt | B1 duplicate ownership and forgotten checkout deny |
| Immutable canonical snapshots | B1 immutable canonical request and actor snapshots |
| Actual runner lookup, replacement and peer, revoked grant, cleanup | B1 real B09 runner binds actual checkout and canonical lookup |

Three new mandatory inert mutation controls OPERATION, ACTOR, REQUEST must fail with exact DBT_B1_<KIND>_VIOLATION, restore byte-for-byte and pass restored positive and full suite. Mutant processes receive no database configuration. Targets 477 backend + 243 frontend = 720 regressions, 31 controls, not verified until exact-head logs. Existing 28 controls and 712 regressions retained.

## Retained limitations and next gate

All B09/G3-04 limitations remain: shared-cluster logical isolation, disposable synthetic CI only, no real outage, production/provider operational recovery or PITR, no verified operational RPO/RTO. CI witness shares host, controller and receipt provenance are trusted, simultaneous rollback may evade agreement. Independent production witness backup lineage and independent administrative/recovery boundaries required. Real network/commit interruption, durable global authority, revoked-actor reconciliation, secret-manager withdrawal, aggregate quotas, provider TLS/behavior, retention and customer-facing migration remain open. Separately approve independent production witness and real restore drill alongside first client before customer data. PID-only action-boundary race unresolved: no forced action. Separate review/authorization for merge and each subsequent gate; no production authorization or spending.
