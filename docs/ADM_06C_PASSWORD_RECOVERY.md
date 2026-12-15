# ADM-06C — Password recovery and account session revocation

Authorized baseline 43869883963a0853c9972cd3f147c842aeeb6443. Disposable CI only. B5 NO-GO. No hosted deployment, hosted migrations, live routes, real email or expenditure.

## Candidate and authority boundary

A separate disposable schema fmr_recovery, NOLOGIN capability owner and independent execute-only login expose two fixed SECURITY DEFINER functions. Existing general runtime grants, migrations and tenant RLS are unchanged. Only approved synthetic accounts in the reserved example.invalid domain are eligible. A separate synthetic probe can inspect reset state and adjust fixture timestamps, not consume tokens or modify account credentials. A global account reset revokes all existing sessions for that account across memberships and legacy/opaque credential kinds; it never revokes another user's sessions. Account row locks serialize with opaque/tenant issuance and password changes. The legacy JWT login path does not participate in that lock protocol; live cutover remains blocked.

One outstanding 32-byte CSPRNG token per account, domain-separated SHA-256 digest only, 30-minute DB-clock lifetime, credential/email fingerprints, supersession, atomic consumption, password update and session revocation in one transaction. No raw reset token in SQL, HTTP response, or persistent mail queue. Unknown/ineligible and eligible request responses are generic; actual timing equivalence is not established. Delivery is an injected synthetic sink only after confirmed commit and admission release, no real email, no automatic replay. If delivery is uncertain, a new request can supersede the token. No production outbox, delivery status or cleanup job is claimed.

Recovery uses the existing gated ADM06A shared account/IP admission budget. Request uses canonical account email; confirmation uses token-digest-derived synthetic account bucket and shared direct socket IP budget. Both acquire before work, release before response, fail closed on uncertainty. No live rate-limit activation. Existing login/register semantics retained. The CI-only boundary, fixed loopback database, fixed roles, environment gate and reserved account domain do not constitute a production deployment policy.

New password policy candidate: 15–256 Unicode code points, max 1024 UTF-8 bytes, reject NUL/lone surrogate, explicit injected synthetic blocklist. No silent truncation. Node >=24.7 native Argon2id, 16-byte salt, 32-byte tag, 19 MiB, two passes, one lane, strict versioned encoding. Candidate verification supports bounded legacy bcrypt and rejects >72-byte bcrypt input. Existing production login verifier is NOT changed to accept this format. Production blocklist, benchmarks, shared signup/change/login compatibility, full Unicode normalization policy, atomic hash upgrade and MFA remain gates. No live account password reset.

## Mandatory acceptance

Nine additional tests, expected 599 backend + 260 frontend = 859 regressions, prior 850 and 53 mandatory negative controls preserved. Exact-head CI pending. Evidence markers:
- ADM06C_RECOVERY_PRIVILEGE_BOUNDARY_VERIFIED
- ADM06C_GENERIC_DIGEST_EXPIRY_VERIFIED
- ADM06C_PASSWORD_POLICY_HASH_VERIFIED
- ADM06C_GLOBAL_SESSION_REVOCATION_VERIFIED
- ADM06C_STALE_TOKEN_DENIAL_VERIFIED
- ADM06C_CONCURRENT_SINGLE_USE_VERIFIED
- ADM06C_ROLLBACK_UNCERTAIN_COMMIT_VERIFIED
- ADM06C_SHARED_ADMISSION_DELIVERY_VERIFIED
- ADM06C_REAL_TLS_RECOVERY_VERIFIED

Real PostgreSQL acceptance, explicit synthetic commit failures and actual loopback HTTPS with a temporary self-signed certificate trusted only by the test client. No real browser password recovery UI, public PKI, hosted ingress, email provider or live account acceptance. Simulated timestamps and lost commit acknowledgments are bounded fixture evidence. No production release gate closed. Exact review and separate merge authorization required.
