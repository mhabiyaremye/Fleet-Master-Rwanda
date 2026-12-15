# ADM-06D.1 — Session-bound WebAuthn step-up foundation
Authorized master ac4262c80eca405d36c5d5f4d724d127c9a26645. Disposable CI only; B5 NO-GO. No hosted deployment, migration, live MFA, expenditure or merge authorization.

## Scope and trust boundary
This is the first independently reviewable slice of ADM-06D, not complete privileged-login MFA. No active auth route, opaque repository, tenant transaction or existing runtime grant changed. Dedicated NOLOGIN owner and execute-only CI role expose fixed routines; separate probe provisions synthetic ES256 keys and observes synthetic state. Lock-only column grants for the isolated owner mirror the existing dormant runtime convention; existing roles receive no grants. Only approved synthetic example.invalid accounts with a live opaque tenant session and approved membership in an active organization are eligible. Roles: admin, Fleet Manager, Finance Manager; Driver denied. The executor and server verifier are trusted; the capability is not a security boundary against a compromised verifier or database owner.

The begin/confirm/action candidate uses the existing cookie, CSRF, same-origin request boundary and shared admission leases, gated by both disposable flags and localhost HTTPS. Random 32-byte challenge, UUID and SHA-256 digest persisted; one outstanding challenge per session, expires after two minutes, superseded by next challenge. Challenge and proof bind exact server-derived user, organization, membership, role, session version, credential ID and key digest. Verification uses native crypto ES256 with previously provisioned SPKI P-256 public key, bounded canonical base64url, challenge, exact origin, RP ID hash, user presence and verification, monotonic nonzero signature counter, signature over authenticator data and client-data hash. Reference W3C WebAuthn Level 3 section 7.2: https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion . This intentionally rejects backup/extension/attestation flags and counterless authenticators; accepts only a narrow compact Chromium-compatible client-data profile. Not a general-purpose WebAuthn implementation or a replacement for a reviewed library.

Confirmation is atomic under account -> membership/organization -> session -> credential -> challenge locks; compare-and-set counter and single-use challenge, recheck session and challenge expiry after locks. Fixed synthetic sensitive event requires confirmed proof within five minutes, consumes it in the same transaction as the event. No transferable grant or arbitrary business SQL. Does not refresh session activity. Wrong session/tenant/version, live role mismatch, disabled credential, revoked/expired session and used proof denied. A genuine session plus proof is necessary; fixture provisioning is not a secure registration ceremony. No legacy bearer fallback in this harness. No automatic retry after uncertain commit. Per-session digest-derived admission budget and shared direct-source IP budget; no production proxy policy.

## Mandatory CI evidence
Expected 611 backend +260 frontend =871 tests; prior 859, 53 mandatory negative controls, 36 tenant responsive checks retained. Twelve new acceptance tests:
- ADM06D1_PRIVILEGE_BOUNDARY_VERIFIED
- ADM06D1_CHALLENGE_PROVENANCE_VERIFIED
- ADM06D1_ASSERTION_CRYPTO_BOUNDARY_VERIFIED
- ADM06D1_SINGLE_USE_SCOPED_EFFECT_VERIFIED
- ADM06D1_STALE_CHALLENGE_ISOLATION_VERIFIED
- ADM06D1_STEP_UP_EXPIRY_VERIFIED
- ADM06D1_LIVE_AUTHORITY_VERIFIED
- ADM06D1_REPLAY_COUNTER_VERIFIED
- ADM06D1_UNCERTAIN_EFFECT_VERIFIED
- ADM06D1_CHROMIUM_WEBAUTHN_VERIFIED
- ADM06D1_FINANCE_VERSION_BINDING_VERIFIED
- ADM06D1_SESSION_EXPIRY_ADMISSION_VERIFIED

Actual browser candidate uses CDP virtual authenticator, synthetic private key, synthetic opaque session and certificate-specific trust exception on loopback TLS. No physical authenticator or registration acceptance. Evidence pending exact-head CI.

## Remaining ADM-06D slices and release gates
D.2: reviewed WebAuthn library/locked dependencies, verified enrollment/credential lifecycle, password + MFA before privileged session issuance (atomic live authority and proof binding), no password-only fallback for privileged roles, secure MFA recovery/revocation, bounded challenge cleanup. D.3: integrate sensitive-action classification and transaction-bound step-up with real business routes, actual enrollment/login browser acceptance. Revalidation does not detect role/status/credential disable-then-restore cycles if identifiers and role return to their prior values; authoritative security epoch or mandatory rotation/invalidation is required before live activation. Full authenticator compatibility, multiple credentials, backups/counterless policy, real user recovery, Safari/Firefox, public PKI and ingress gates remain open. No AUTH14 closure claimed. D.1 is not production-ready MFA. Separate exact-head review and merge authorization required.
