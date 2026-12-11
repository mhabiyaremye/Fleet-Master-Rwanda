# G3-04A.3 — Bounded independent observation candidate

Owner authorization 2026-12-11 against exact verified master 40e33fcb46f2d032c947437e6ccea0ef012d20f4, push Backend 48735147313 and Frontend 48735147271: 458+243 passing regressions and 23 mandatory negative controls. Inert tests, read-only disposable observations and mutation controls only. No actual cancellation, termination, elevated privileges, deployment, hosted changes, expenditure or merge without separate review and authorization.

## Evidence contract

| Gate | Test evidence |
| --- | --- |
| Freshness | A3 stale observation denies; A3 exact increasing microseconds and replayed timestamp |
| Absolute deadline | A3 absolute deadline denies |
| Independent observer | A3 non-independent observer denies |
| Physical identity | A3 wrong physical identity denies |
| Capacity retention | A3 invisible row retains capacity |
| Poll budget / monotonic clock | A3 attempts bounded and monotonic clock rollback denies |
| Single outstanding ticket / terminal state | A3 overlap wrong ticket and late receipt cannot reopen window |
| Invalid evidence and scope | A3 malformed timestamps and wrong scope remain unresolved |
| Bounded caller wait | A3 bounded read timeout retains quarantine without retry or cancellation |
| Restricted real observation and unchanged peer | A3 real disposable independent bounded read-only observations |

Five mandatory inert guard mutations: FRESHNESS, DEADLINE, INDEPENDENCE, IDENTITY, QUARANTINE. Each must produce its corresponding DBT_A3_<KIND>_VIOLATION assertion, restore the source byte-for-byte and pass restored positive and full suite. Mutated runs receive no database configuration. Target counts: 469 backend + 243 frontend = 712 regressions and 28 controls; not verified until exact-head logs inspected. Existing gates retained.

The model snapshots a trusted target and independent same-scope observer, checks exact database/OID, login, PID/start, tenant/locator/endpoint, tag, address/port and postmaster epoch. BigInt microsecond timestamps must strictly exceed the trusted baseline and subsequent watermark. Local opaque one-use ticket, monotonic absolute deadline, maximum attempts and one outstanding read; late or invalid observations cannot reopen a terminal window. Missing/hidden rows are unresolved, never closure. Capacity is retained in every reachable model state; no release API. Bounded read races a timer against the read only; it does not cancel or interrupt underlying work, and timeout is terminal with no retry. Timers are cooperative, not hard real-time guarantees. No production runtime integration.

Real disposable fixture uses existing A and B restricted logins (no new grants), one separate same-role observer for A, single autocommit read-only statement with server clock_timestamp and exact microsecond text, two polling attempts within a 3000 ms monotonic window and at most 1000 ms caller wait per read. These are test budgets only. Current and witness bindings verified before and after, A and B identities and SELECT liveness preserved. No actual closure experiment beyond ordinary test cleanup. Read-only observations prove presence of a matching visible tuple, not definitive absence, action safety, or physical closure. The independent observer is a separate connection, not an independently authenticated principal or administrative domain; receipt inputs and baseline are trusted, increasing timestamps alone cannot prove authenticity or prevent a dishonest adapter inventing newer evidence. No authenticated cluster identity, cross-replica ownership, operation/generation authority binding to the actual B09 runner, replacement-role independent observer, or real interrupted COMMIT proven. The prior PID-only action race remains unresolved. No real timeout of PostgreSQL is induced; caller timeout and late results tested inertly. The fixture does not claim server cancellation or release of a real quota.

## Retained limits and first-client trigger

All B09/G3-04 limitations remain: shared-cluster logical isolation, disposable synthetic CI only, no real outage or production/provider recovery proof, no production PITR or verified operational RPO/RTO. CI witness shares host, controller is trusted, simultaneous rollback can evade agreement, provenance not independently authenticated. Independent production witness backup lineage and administration/recovery boundaries remain required. Real network/commit interruption, durable global authority, revoked-actor reconciliation, secret-manager withdrawal, aggregate quotas, provider TLS/behavior, retention and customer migration remain open. Separately approve independent production witness and real restore drill alongside first client before customer data. No spending, production authorization or subsequent implementation authorization. Separate exact-head review, explicit merge decision and independent post-merge verification required.
