# ADM-05A — Restricted membership audit reader

Authorized baseline: e680cac2f610c29dfea1eb57a5efe8c74847a01a. Disposable CI only; B5 NO-GO. No hosted migrations, deployment, historical modifications or unauthorized merge.

## Contract and boundaries

Additive dormant candidate 0024 creates one function, no tables or grants to application roles. Separate CI installation provisions a dedicated login (fleet_master_audit_reader) with schema usage and EXECUTE on only the new read function, and a nonlogin definer (fleet_master_audit_owner) with explicit column SELECT grants for live authority and audit projections. Neither has write grants or role inheritance, and the definer has no password, digest or operation-ID access. Existing runtime, operational, lifecycle and decision grants remain unchanged. No HTTP endpoint, application pool or UI activation in ADM-05A.

Trusted service caller must verify JWT before passing exact session/user/organization identity. Function requires the dedicated session/effective role pair, read-only READ COMMITTED transaction, live approved Administrator membership, approved global account, active organization, unrevoked legacy JWT session, nonexpired absolute and idle time. Explicit organization predicates on target and each audit source. Missing or foreign target has identical denial; nonadmin or invalid authority denied first. History is independent of target's current status or operational eligibility. Any same-organization live Administrator can read the permitted audit timeline, unlike actor-specific uncertain-operation reconciliation.

The definer has SELECT only: no row-lock UPDATE grant. Authority is checked before retrieval and rechecked in a fresh READ COMMITTED snapshot after retrieval. A revocation committed during a blocked audit read is denied on recheck. This is not a linearizable lock-through-response revocation guarantee; a change after the final check remains possible. Future API must verify token and current context at its boundary and use bounded transactions and no caching. No claim of production authority semantics.

## Pagination

Initial cursor "-1"; recorded approval/rejection has logical cursor "0"; lifecycle versions are positive decimal strings. Order follows logical event sequence, not wall-clock timestamps. Use keyset limit 1–100 with one lookahead; nextCursor is last returned cursor only if more rows exist. Pages are live, not a frozen export snapshot; append-only events can appear after a prior terminal page. No fabricated approval or historical name; attribution is immutable actor membership ID, with UTC microsecond timestamp and recorded role/status transitions. No email, password, token, global employee identity or operation ID returned. Legacy memberships without recorded events return an empty page, not invented history.

## Evidence required

Preserve all 831 existing regression tests and 53 mandatory negative controls, 36 tenant responsive checks and ADM04B markers. Four new real PostgreSQL integration tests (expected 578 backend +257 frontend =835) cover role and direct ACL denials, exact bigint identity and causal pagination with actual committed approval/rejection and lifecycle events, peer tenant sharing a global account, empty legacy history, actor attribution, unchanged tables and sessions, invalid/expired/revoked/idle and inactive authority, and committed revocation while a read blocks. Require ADM05A_AUDIT_PRIVILEGE_BOUNDARY_VERIFIED, ADM05A_AUDIT_PAGINATION_AND_INTEGRITY_VERIFIED, ADM05A_AUDIT_AUTHORITY_DENIALS_VERIFIED and ADM05A_AUDIT_REVOCATION_RECHECK_VERIFIED. Exact-head CI and review pending.

ADM-05B remains separate: historical identity/assignment/trip read projections with restricted operational read access, strict TS/Zod API and UI, authorization and real browser evidence. No change to assignment eligibility. Further hosted release gates, cross-device pending intent reconciliation, operational policy, actual owner acceptance and Safari/Firefox remain unresolved.
