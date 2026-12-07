# Authentication security acceptance matrix
2026-12-07 | Owner-defined AUTH-01–19 and accepted clarifications. All requirements OPEN until verified. All mandatory except optional concurrency cap. Evidence must include exact commit, CI run, test case, environment and reviewer. No design document counts as implementation.

| ID | Component | Requirement and acceptance | Gate |
|---|---|---|---|
| AUTH-01 | Credential | CSPRNG 32 bytes, canonical base64url, no user-derived input; distinct login credentials, unique digest constraint and collision retry/fail closed | A4.1–2 |
| AUTH-02 | Cookie | __Host-fmr_session; Secure; HttpOnly; SameSite=Lax; Path=/; no Domain; inspect response and HTTPS browser document.cookie/HTTP negative tests | A4.1–3/A10 |
| AUTH-03 | Storage | SHA-256 or HMAC-SHA-256 digest only; bound lookup; plaintext absent from DB, backups, logs; digest replay rejected | A4.2/A9 |
| AUTH-04 | Absolute lifetime | Eight hours from creation; server rejects at expiry and 8h+1s despite activity | A4.2 |
| AUTH-05 | Idle | Ten minutes since last qualifying activity; 401 after timeout; throttle projection writes (e.g. once/minute) only with exact authoritative activity preserved, otherwise write per request; client warning before earliest expiry, no automatic keepalive | A4.2–3 |
| AUTH-06 | Role | Current server role per request, change effective next request, no client role authority | A4.3/A5 |
| AUTH-07 | Organization | Active membership per request, removed member denied next request; all organization-owned queries scoped; foreign objects 403/404; preserve RLS and role guard | A5 |
| AUTH-08 | Logout | Server revocation, matching expired cookie, replay 401; logout everywhere revokes all user sessions; cross-tab delayed response tests | A4.3/A8 |
| AUTH-09 | CSRF | Exact Origin or Referer fallback only if absent; reject bad/missing provenance; session-bound custom header, foreign/missing token rejected; no business or security authority changes via GET | A4.1–3 |
| AUTH-10 | Password | Shared signup/change/reset validation, 15+ code points for password-only or 8+ with mandatory MFA, allow at least 64 Unicode code points, no composition rules, compromised-password blocklist, no silent truncation; Argon2id target and legacy bcrypt cost >=10 with atomic upgrade on login | A7 |
| AUTH-11 | Abuse | Atomic account/IP rate limits, progressive bounded cooldown, no indefinite lockout; IP spraying throttled; equivalent dummy work, same generic response, statistically test timing; shared state and bounded admission | A6 |
| AUTH-12 | Logs | Redact Cookie, Set-Cookie, Authorization, passwords, CSRF, reset links and credential digests; automated test; keyed session-ID fingerprint, no raw token | A7 |
| AUTH-13 | Rotation | Fresh token on login, privilege change, password change; prior token invalid; password change revokes other sessions; elevated access requires reauth | A4.2–3/A8 |
| AUTH-14 | MFA | Mandatory privileged-role login MFA and sensitive action step-up within 5 minutes; deny 401/403 without required factor or freshness; enrollment/recovery/replay tests | A8 |
| AUTH-15 | Reset | Single-use digest-only token, 30-minute expiry, equivalent known/unknown response; used/expired rejected; reset revokes all sessions | A8 |
| AUTH-16 | Transport | HTTPS redirect at ingress, HSTS, explicit origin policy, same-origin browser client; CSP blocks inline script, actual browser/host verification | A7/A10 |
| AUTH-17 | Sessions UX | Own active session list, per-session revocation, revoked credential denied next request; concurrency cap optional | A8 |
| AUTH-18 | Cleanup | Scheduled bounded purge of expired/revoked rows older than approved retention; job success/failure evidence and failure alert; retain required audit separately | A8/A10 |
| AUTH-19 | Anomalies | Trusted IP and sanitized bounded UA changes produce restricted audit event, not hard binding or termination | A7 |

## Interpretations and constraints
- Owner acknowledged SameSite=Lax, Referer fallback, cookie clearing, session management, MFA, cleanup and password/timing clarifications on 2026-12-07. NIST SP 800-63B-4 specifies 15 minimum for single factor, 8 minimum with MFA, recommends at least 64 maximum, Unicode and blocklist. OWASP favors Argon2id; cost factor 10+ applies to legacy bcrypt, not Argon2id parameters. Select benchmarked parameters before activation. Never truncate Unicode passwords; legacy over-72-byte input requires recovery rather than treating a suffix as verified. Preserve legacy normalization until versioned upgrade. Do not falsely claim identical network timing or mathematically impossible collision; use uniform verification paths, statistics and uniqueness invariant.
- Strict Origin comparison against configured trusted origin; no fallback for explicit null/foreign/malformed Origin. Login/register use custom request marker because no authenticated session exists; authenticated unsafe actions require session-bound CSRF. GET/HEAD may update activity/audit only, not domain or authority state.
- Exact ten-minute idle semantics take precedence over example write frequency. Do not use stale DB timestamps as exact activity without authoritative shared state. Client warning target 60 seconds before expiry; server remains authoritative. Tests use controlled clocks; no extension beyond absolute expiry.
- Current role/membership effective on next request; rotation requires validated authority. No automatic privilege elevation of an old session. Logout-all applies globally to authenticated user's sessions, not arbitrary supplied user IDs; step-up and current-session binding. Cookie clearing may race with later login; serialize where possible and test safe reauthentication on lost newer cookie.
- Define privileged roles (at least admin, fleet and finance roles with sensitive permissions) and sensitive action inventory before MFA wiring, prefer phishing-resistant WebAuthn, evaluate recovery and device support. No email-only MFA. Reset links and MFA recovery secrets must not enter logs or analytics.
- IP/UA anomaly logging is personal data: trusted proxy validation, sanitization, access controls, retention and privacy review. No raw request headers. Retention and alert delivery owner-approved before cleanup enabled.
- Preserve existing deployment and tenant production guard. Add only versioned migrations against isolated synthetic DB; no current hosted writes or deployment until approved paired release. Exact checkout inventory, HTTPS and two-organization integration, restore rehearsal, independent review mandatory. No CI-only security sign-off.

References: https://pages.nist.gov/800-63-4/sp800-63b/authenticators/ ; https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
