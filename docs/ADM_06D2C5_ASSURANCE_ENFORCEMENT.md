# ADM-06D.2C.5 — Privileged MFA assurance and consumer enforcement

## C5.1 — private assurance predicate candidate (23 December 2026)

Authorized base: master `841544e5f00f0d13512ad5341eea0e40184d685b` (PR #129 merged).
Independent push CI: Backend CI 51262072207 and Frontend CI 51262072313;
672 backend + 266 frontend regression tests, 53 mandatory negative controls,
27 C4 markers, 36 tenant responsive checks. No failures or skipped regression tests.

Scope: Phase 1 authentication. Add a disposable SQL predicate and rollback-only
witnesses; no production migration, application mount, route, runtime grant,
hosted deployment, live activation, expenditure, or B5 gate change. Existing tests
and their registrations are untouched. CI runs the new fixture after the
established mandatory regression suite; acceptance remains pending exact-head CI.

The predicate requires the C4 completion receipt, consumed claim, exact opaque
session ID/version/digest, account/tenant/membership/role, current approved
authority, enrolled credential and key digest, matching four generations and
live lifetime. Benign activity/counter advancement remains valid. No receipt
freshness cutoff intended for commit reconciliation is imported into ordinary
session lifetime. Only a dedicated NOLOGIN fixture role can execute; the
NOLOGIN owner has narrow SELECT grants and a fixed search path. No grant to
general runtime or application roles. A point-in-time boolean is **not**
business transaction authority. This candidate may not be mounted.

The rollback-only witness uses the real C4 database finalizer with synthetic
trusted evidence (not fresh browser assertion proof), validates exact identity
and digest binding, denies another unassured session of the same account,
checks revocation and authority ABA, and preserves benign activity and counter
changes. A later C5 browser and concurrency suite is mandatory.

## Consumer inventory and remaining enforcement

| Boundary | Existing source entry points | Required C5 follow-up |
| --- | --- | --- |
| Password-only opaque issue/read | backend/src/modules/auth/opaque-session.repository.js; opaque-auth-http.js | Deny privileged issuance at repository boundary, retain Driver only while current authority remains Driver; revalidate assurance before read and idle touch. |
| Legacy global JWT | backend/src/modules/auth/auth.service.js; auth.routes.js; backend/src/middleware/authentication.js; authorization.js | Deny legacy privileged issuance and authorization in candidate, including legacy accounts/vehicle/maintenance/fuel routes. |
| Tenant JWT | backend/src/modules/auth/tenant-login.service.js; organization-session.js; tenant-auth.routes.js; backend/src/middleware/tenant-authentication.js; tenant-transaction.js | Deny privileged JWT issuance and every protected transaction, including direct service invocation and promotion. |
| Protected opaque requests | backend/src/middleware/opaque-protected-request.js; opaque-tenant-transaction.js; opaque-legacy-profile.js | Enforce matching assurance under authority/credential/session locks and final commit recheck; enforce cookie/version/CSRF, no forged or copied grants. |
| Recovery and tenant selection | backend/src/modules/auth/password-recovery.cjs; preauth-service.cjs; privileged-session-service.cjs; opaque-session.repository.js | Recovery revokes authority, never creates privileged assurance; deny tenant-switch, refresh and rotation inheritance. No legacy bypass. |
| Step-up and enrollment | backend/src/modules/auth/step-up-integration.cjs; enrollment-service.cjs; enrollment-registration.cjs | Do not mistake enrollment or operation-specific step-up proof for privileged login assurance. |
| Tenant operational and employee routes | backend/src/modules/tenant/tenant.routes.js; authorized-maintenance.service.js; tenant service modules and membership/invitation/history handlers | Review all directly and indirectly invoked service authorization boundaries, including read and write paths. |

This is a working inventory, not a complete proof of every consumer.
Further work: locked authorization boundary and contention/ABA witness; direct
password/JWT/role-promotion/recovery/tenant-switch denial; real browser
cookie/CSRF and every privileged consumer; negative mutation controls; C6
exact-head integrated review. AUTH14, B5 NO-GO and all release gates remain open.

## First candidate CI correction

Exact first head `e0a24b3006ecd7b22f6c77c3355b64495a11e064`:
Backend CI 51263636270 passed all 672 existing registered regressions but failed
at the new PL/pgSQL privilege audit (unparenthesized CASE after IF); the C5 SQL
witness did not run. Frontend CI 51263636237 succeeded. Replace the ambiguous CASE
with explicit IF/ELSIF branches; retain all role/relation checks and reject
sequence access by the assurance owner as well. Exact corrected-head CI pending.

Further consumer scan: direct verifyTenantToken consumers include
`tenant-invitation-accept.cjs`, `tenant-invitation-issue.cjs`,
`tenant-invitation-management-http.cjs`, `tenant-onboarding-renewal.cjs`,
`tenant-membership-mutation.mts`, `tenant-membership-lifecycle.mts`, and
`tenant-employee-history.mts`. Staging-access JWT is a separate ingress gate,
not account assurance. Frontend legacy sessionStorage and Bearer consumers
remain unchanged; cookie-session and CSRF cutover requires full C5 proof.
C5 must also ensure that revocation/identity rebinding cannot restore previously
invalidated session assurance (including direct repository and transaction
paths), and test idle/absolute expiry and valid aging beyond the two-minute
reconciliation window. The isolated C5.1 predicate is not a durable tombstone
or a locked authorization boundary.


## C5.2 — locked transaction candidate (23 December 2026)

Starting exact C5.1 head `f04fd69d89dbb52dc75ad942d573e60b918d8eec`
was qualified by Backend CI 51264564251 and Frontend CI 51264564206:
938 existing regression tests, 53 negative controls, 27 C4 markers, 36
tenant responsive checks and six new C5.1 markers.

This additive disposable fixture is installed *after* the original regression
suite and the C5.1 witness. It does not modify application sources, existing
migrations, login assignment, runtime grants, dependencies or release gates.

- A BEFORE UPDATE guard on opaque sessions denies credential identity and
  absolute deadline changes, irreversible revocation restoration and renewed
  activity after idle/absolute expiry. Normal forward activity, first revocation
  and C4's fixed eight-hour lifetime are preserved. A receipt's existing foreign
  key also prevents deletion of its referenced session. Retention and production
  revocation/cleanup policy remain separate review gates.
- A new NOLOGIN definer with narrowly audited column grants acquires account,
  membership/organization, credential, operation and session locks in C4 order.
  Only the existing isolated NOLOGIN assurance role can invoke the fixed
  effect routine. The helper is not directly executable by the fixture caller.
  Receipt and assurance are immutable to runtime logins, and no existing role
  is given new write access there. READ COMMITTED only; check current time
  and exact C5.1 assurance *after* acquiring locks. A synthetic effect is
  written in the same transaction, followed by a second locked assurance
  check; failure after a write raises and rolls back, not a success flag.
  No arbitrary SQL/callback, no reusable/transferable authorization grant.
- CI verifies the real C4 synthetic finalizer, explicit NOLOGIN capability
  and password-only denial, duplicate effect, immutable identity and
  revocation, valid aging past the reconciliation window, idle and absolute
  expiry, actual blocked sessions observed via pg_blocking_pids, committed
  authority ABA while waiting, revocation before and after business work, idle
  expiry during a wait, and rollback of a synthetic effect when a test-only
  trigger invalidates session assurance after the write. Historical synthetic
  receipts test timing without a long sleep; they are not browser proofs.
  Committed inert fixture rows remain only until container teardown.

This is a transaction-level **fixture** and not authorization of the actual
business services. The effect routine checks at the end of its fixed SQL
work, not an arbitrary application's eventual COMMIT. Application transaction
integration must recheck at the real commit boundary and enforce trusted
callback scope/role. No password-only privileged access is granted by the
fixture; actual password/legacy issuance paths remain unchanged and must be
explicitly denied in a candidate before C5 completion. C5.3 must cover
direct issuance, role/tenant switch, recovery, legacy JWT and every HTTP,
service and definer consumer (including membership/audit/onboarding), real
browser cookie/CSRF, negative mutation controls and final C6 exact-head review.
B5 NO-GO and AUTH14 remain open. Qualification pending exact-head CI.


## C5.3A — actual application candidate boundary (23 December 2026)

Starting qualified C5.2 head `469eb0b903c52c648206a68d463009eac2182d62`;
Backend CI 51280064166, Frontend CI 51280064185. Scope remains Phase 1.
- Explicit disposable-only candidate configuration; an invalid explicit flag fails
  closed. Ordinary execution without the flag retains baseline behavior.
- Password-only issuance is limited to current approved tenant Drivers, before
  any source rotation. Global/tenant legacy JWT issuance and verification and
  legacy opaque authorization are denied in this mode. A disposable database
  trigger independently rejects new legacy/global and password-only privileged
  sessions; existing legacy JWT rows are revoked only in the throwaway database.
- A dedicated synthetic CI runtime has equivalent baseline public column grants,
  restricted operational role membership and exactly one new MFA routine
  capability, the locked boolean predicate. Existing general runtime grants
  are unchanged. The C4 definer is the only privileged issuance exception.
- The actual opaque session repository checks the locked predicate after account
  and membership locks and before the session lock. Actual opaque preflight
  stores the exact credential digest privately in a one-use grant. The actual
  tenant business helper checks digest, authority, assurance and time before
  entering the restricted RLS role and rechecks before actual COMMIT. No raw
  credential or digest is exposed in the request access projection.
- CI witnesses Driver issuance, role/tenant switch denial, direct SQL and JWT
  denial, privileged candidate reads for all three privileged roles, CSRF,
  version, role and grant replay rejection, actual scoped vehicle read and
  Fleet Manager write, authority ABA denial, post-effect invalidation and rollback
  via a temporary disposable trigger, and no direct MFA data access.

This is not live activation. The positive privileged sessions are constructed
with real C4 SQL finalization and synthetic trusted assertion evidence, not
a new real browser assertion to actual business route. The application
primitives remain unmounted. Complete route inventory, actual HTTP/browser
flow, membership/audit/onboarding definer conversion, recovery/step-up,
contention/commit fault injection in actual application transactions, and
C6 final review remain mandatory. No production migration, dependency
change, hosted deployment or existing general runtime grant change.
B5 NO-GO and AUTH14 remain open; exact-head candidate CI pending.

### First C5.3A qualification attempt
Head `6bd4e87157a332c877bda1da79b91e230a1d23ed`: Backend CI 51283148194 passed
672/672 established tests, all preceding C5 witnesses, the candidate ACL and
issuance fence, and password/legacy issuance and promotion denial. It failed
before the positive assurance test because independent fixture clock samples
violated the existing exact two-minute preauth operation lifetime constraint.
Frontend CI 51283148183 passed 266/266 and responsive browser checks. Correct
only the test timestamp construction using one materialized database tick;
no relaxation of the existing constraint or product behavior. Repeat exact-head
CI; do not qualify the candidate based on the incomplete first run.


## C5.3A corrected-head qualification
Head `0a75bf37a460712e279108d4a2f3e8da836b0782`: Backend CI 51284100672
and Frontend CI 51284100683 passed. Independent raw output confirmed 672
backend + 266 frontend regression passes, 27 C4 and 19 C5 markers, 36
tenant responsive checks and frontend Chromium responsive success. Mandatory
negative-control steps passed; independent full recount remains outstanding.

## C5.3B — mounted vehicle HTTP candidate
Reuse existing vehicle list, detail and create handlers and their queries.
The disposable-only router selects the opaque preflight and actual locked
business transaction, without aliasing opaque access into legacy JWT access.
The service fixes the Fleet Manager role and read/write effect; copied or
method-mismatched grants fail closed. Other tenant endpoints are explicitly
denied in candidate mode instead of falling through to legacy authorization.
Baseline mode retains the existing routes and service transaction semantics.

The existing guarded disposable verifier exercises the actual Express tenant
router over loopback TLS with an ephemeral trusted certificate, synthetic C4
assurance, cookie/version/CSRF headers, scoped list/detail/create, foreign
tenant denial, role denial, missing configuration, unsupported routes,
copied/method-mismatched grants and revocation. A new mandatory marker follows
all assertions. This is real HTTP, not browser WebAuthn acceptance.
Exact-head CI pending. Remaining operational, membership/audit/onboarding,
recovery, browser issuance/consumer paths and C6 are open. No production
migration, general runtime grant, hosted activation or B5 change.

## C5.3C — directory, operational reads and message HTTP candidate

Starting qualified head `ef707bde6e2ce6b9c6bd5aaa2c72ed40baa5c512`;
Backend CI 51318958973 and Frontend CI 51318958971 passed (938 regression
tests, 53 mandatory negative-control executions, 27 C4 / 20 C5 distinct
markers and 36 tenant responsive checks; detailed evidence on PR #151).
Extend the existing guarded router with fixed roles for employee directory,
summary and detail; driver directory; trip list/detail and expense list;
maintenance list, budget list and reconciliation list; fuel budget list/detail;
and communication contacts, inbox/sent list, send and acknowledge.
Shared candidate transaction dispatch preserves the no-flag legacy path.
Pure reads use the existing SELECT-only role; message mutations use the
existing write role with method-bound cookie/version/CSRF preflight.

A service-declared typed business rejection may be returned only after
scope, role, assurance and time rechecks and a confirmed rollback; unexpected
SQL errors and ambiguous outcomes remain generic failures. Employee detail
does not advertise unconverted mutation or audit capabilities. Tests use
actual loopback TLS Express paths and real persisted synthetic messages,
tenant/role denial, CSRF denial, idempotency, rejection and read ownership.
The new mandatory verifier marker is emitted only after these assertions.
Exact-head CI is required; no browser WebAuthn claim.

Still denied: assignment, trip and financial writes, balance GET with row
locking, document listing with row locks, document file access GET with
audit INSERT, document mutations, membership/audit/onboarding definer
consumers, recovery and other unconverted entry points. No new grants,
migration, dependency, hosted activation or release permission. B5 NO-GO,
AUTH14 and C6 remain open.

### C5.3C qualified evidence
Head `23dd6e24e0766267a89a13519eec2ac6fa3adebf`, Backend CI #609
(51325312904), Frontend CI #589 (51325312914). Detailed logs confirmed
938/938 tests, 53 mandatory negative controls, 27 C4 / 21 C5 distinct
markers, 36 tenant responsive checks and frontend Chromium success.
Recorded on PR #151 comment 7991644106.

## C5.3D — genuine browser application authentication candidate
Mount the existing opaque authentication HTTP handlers and fresh privileged
begin/complete endpoints only behind the strict CI-only tenant/loopback
candidate switch. No legacy fallback; separately mounted unconverted
onboarding entry points stay closed. Fresh privileged assertion uses real
admission, credential snapshot, verifier, atomic finalizer and exact
assured session re-observation before delivering the existing HttpOnly
cookie. The prior-cookie privileged flow is deliberately denied; existing
C4 rotation mechanisms are not yet mounted. Candidate Driver login uses
the admitted credential verifier and rejects over-72-byte bcrypt input.
No direct session credential appears in JSON.

Extend the established virtual-authenticator Chromium harness to use the real
auth and business routers (only registration setup is synthetic), cookie
store, role and foreign-member denial, missing CSRF and logout, plus Driver
login and role denial; independently inspect both persisted revocations.
C4 process-loss fixture cleanup releases only exact independently observed
dead-worker leases, not any unknown lease. No runtime lease reclamation
behavior changes. Exact-head CI required. Remaining consumer conversion,
rotation HTTP, recovery, real frontend client UX, security review and C6
remain open; B5 NO-GO and all release restrictions unchanged.

### C5.3D first CI attempt
Head `78c7d96ed734d47baf3f8c62cd178b8169bc85f7`: Frontend CI #590
51326875270 passed; Backend CI #610 51326875158 stopped at the established
C4 worker-loss suite (7/8 in that suite) because the fixture cleanup referenced
unassigned `rotationBefore` and `rotationAfter` variables. Capture the returned
lease IDs from both independently verified process-loss exercises before
cleanup. Preserve every original assertion and require exact-head requalification.
The new C5 browser witness did not execute in this attempt.

## C5.3E — recovery compatibility and mounted synthetic recovery
Recovery had a critical integration gap: its existing Argon2id storage
contract could not be used by the bcrypt-only privileged preauthentication
or legacy password verifier. The candidate-only paired verifier supports
the existing canonical Argon2id format and supported bcrypt encodings,
uses both KDF families even for absent/malformed snapshots, and refuses
bcrypt inputs beyond 72 bytes while permitting valid longer Argon2id
inputs. Existing noncandidate verification is unchanged. Timing equivalence,
production KDF calibration and blocklist remain explicit release gates.

Mount the existing restricted synthetic recovery handlers only in the
candidate auth router. No new database grants or real token delivery.
Actual HTTPS tests check equivalent known/unknown responses, cross-origin
denial, one-use reset, two prior Driver sessions durably revoked, old
password denial and no reset credential in HTTP response. The genuine
Chromium test must then sign in using that new Argon2id password and logout;
the privileged Chromium assertion uses the same Argon2id hash format and
a valid password exceeding the bcrypt limit. No hosted activation or phase
exit claim; exact-head CI required.

The historical development roadmap references the existing REPO-01
governance draft PR #123 as the owner-supplied product sequencing source;
do not maintain a competing governance track within the auth candidate.

### C5.3D/E qualified evidence
Head `b546e9665804ed0dff61d0d94c9fc29af6034352`: Backend CI #611
(51328108527) and Frontend CI #591 (51328108614) both passed. Independently
inspected raw logs: 938/938 regression tests, 53 negative-control executions,
27 C4 and 24 C5 distinct markers, 36 tenant responsive checks and frontend
Chromium responsive success. Actual new recovery revocation, browser assertion
to actual protected application and recovery KDF reauthentication markers
were present. PR #151 comment 7992060179 records the evidence.

## C5.3F — inactive frontend cookie controller integration
Extend the existing same-origin client/controller, not the active bearer
workspace: fresh privileged begin/complete, native WebAuthn public-key
assertion, projected profile and independent /me confirmation; confirmed
logout with post-logout /me denial; recovery request and consume with no
profile/token adoption. Session generation invalidates stale work and
unconfirmed mutations keep protected UI locked. Preserve the original
legacy registration, login and transport tests.

The disposable Chromium harness serves the exact controller modules and
must now perform a second real privileged assertion via their native
browser adapter, then actual protected employee access, logout, recovered
Driver sign-in, role denial and logout. Persisted session revocations are
independently checked. Full product App/TenantWorkspace migration, cross-tab
mutation coordination, privileged rotation and registration/definer routes
remain separate gates; no hosted or product UI activation. Exact-head CI
required; B5 NO-GO unchanged.

### C5.3F initial browser result and correction
Head `e6e1335a7b7aefe6a1fdd6d24a24c73fbf98708a`: Frontend CI #592
(51329355364) passed 274/274 tests and responsive Chromium checks; Backend
CI #612 (51329355293) passed the 672-test regression suite but failed the new
controller assertion login with 401. The same user had just completed a
raw privileged assertion; its preauth operation intentionally retains the
two-minute per-account issuance fence even after completion and logout.
Do not shorten expiry, clear the operation, or weaken replay protection.
Require the same-account immediate reissue denial and enroll a separate
synthetic administrator independently with a fresh real Chromium credential
for the controller flow. Verify both administrators' separate session rows
and revocations, plus all existing Driver recovery checks. The temporary
same-account reauthentication restriction remains a functional UX gate.

### C5.3F qualified evidence
Head `64de6d3fe774e9ed31cd530f64f04e9895697467`: Backend CI #613
(51330860357) and Frontend CI #593 (51330860292) passed. Raw logs confirmed
946/946 tests (672 backend/274 frontend), 53 negative controls, 27 C4 and
25 C5 distinct markers, 36 tenant responsive checks and responsive Chromium.
The new controller genuine WebAuthn/browser/logout marker passed. PR #151
comment 7992523321 records exact-head evidence. The same-account issuance
fence remains unchanged and full product UI composition is not yet qualified.

## C5.3G — operational authorization of existing mutations
Use the same candidate-only cookie/session preflight, one-use grant, fixed
role, restricted write-role, tenant RLS boundary and final authority recheck
for fifteen existing mutations: assignment/unassignment; trip planning,
submission, decision, dispatch, departure, return and completion; safety
withdrawal; maintenance budget submission/decision; fuel draft,
submission and decision. The existing legacy path and permissions remain
unchanged. Unexpected SQL errors remain opaque and fail closed rather than
exposing raw query diagnostics; domain conflicts are preserved after a
confirmed rollback. No new business functionality or runtime grants.

Actual TLS candidate routing must verify a same-tenant Fleet Manager,
Driver and Finance Manager lifecycle, role and foreign-tenant denial,
invalid CSRF denial, conflicting repeats, persisted state and no unauthorized
side effects. This is Phase 1 consumer conversion, not completion of Phases
3–5. Expense payment/settlement, locking balance, maintenance execution,
restricted membership and onboarding functions and document workflows
remain closed until individually qualified. B5 NO-GO, exact-head review,
no hosted deployment and no migration unchanged.

### Phase 1 product exit ledger (not a release authorization)
The owner roadmap in governance PR #123 defines the product exit condition;
this engineering ledger does not replace it. Evidence is limited to the
exact CI-qualified candidate, never the hosted application.

| Requirement | Candidate evidence / remaining gate |
| --- | --- |
| Login restrictions | Admitted password verification, role denial and generic credential feedback verified; production proxy/admission and timing calibration open |
| Registration and approval | Existing legacy workflow remains intact; tenant invitation/registration, verified email and restricted account mutation integration still open |
| Password recovery | Synthetic real request and reset, one-use proof, revocation and recovered password login verified; real delivery and production policy open |
| Secure sessions | Opaque digest, cookie/version/CSRF, final authority check and transaction-bound roles verified on qualified routes; privileged rotation, reconnect and cross-tab coordination open |
| MFA | Real Chromium enrollment/assertion and mandatory privileged authentication verified; independent controller Chromium qualification verified; retained per-account issuance fence and recovery path need UX acceptance |
| Logout | Confirmed mounted logout and revocation verified; full workspace/UI and cross-tab acceptance open |
| Authorization | Exact mapped routes only; special definer/locking/document consumers, product UI migration and independent C6 review open |

Do not mark Phase 1 complete solely from unit/regression counts or synthetic
browser checks. Require end-to-end product composition and explicit release
gates before final acceptance. No phase advancement or hosted activation
is implied by this ledger.

### C5.3G qualified evidence
Head `41743ce053c3c2aedaaed599cccb335f97ce01fa`: Backend CI #614
(51332135695) and Frontend CI #594 (51332135590) passed. Raw logs confirmed
946/946 regression tests, 53 negative controls, 27 C4 / 26 C5 distinct
markers, 36 tenant responsive checks and frontend responsive Chromium.
The mounted assignment/trip/finance mutation marker passed, as did the
controller browser marker. PR #151 comment 7992724265 records the evidence.

## C5.3H — browser session mutation coordination
Use the browser's origin-scoped Web Locks and BroadcastChannel in the
inactive cookie controller. Shared locks cover profile restoration and
business requests; exclusive locks cover authentication mutations until the
request/confirmation settles. A competing operation is refused, not retried.
Both application modes share the same lock name because they share a host
cookie. Broadcast only a constant invalidation signal, never profile, proof,
credential, token, session ID or other account material. On receiving a
signal, hide previous authority immediately and require explicit restoration.
Missing browser coordination support fails closed; the Node-only test
context uses its existing isolated controller and deterministic test doubles.

Four new unit tests verify contention, shared/exclusive exclusion, previous
profile invalidation, no network retry and unavailable coordination. The
actual Chromium witness opens a separate real tab sharing the same host
cookie, confirms its privileged profile, logs out from the first tab and
requires the second to lock, refuse stale business access, refuse implicit
restoration and explicitly confirm anonymous. Driver reauthentication and
all prior persisted revocation assertions remain mandatory. This qualifies
cooperating, live candidate controllers only. Browser termination/aborted
server mutations, suspended tabs, visibility reconciliation and full product
App/TenantWorkspace wiring remain open; the server session version and
transaction authority remain decisive. No hosted activation or phase exit.

### C5.3H qualified evidence
Head `79f0a97e01e20d812bd3a1f629e273a126189774`: Backend CI #615
(51333445167) and Frontend CI #595 (51333445203) passed. Raw logs confirm
950/950 tests (672 backend/278 frontend), 53 negative controls, 27 C4 /
27 C5 markers, 36 tenant responsive checks and frontend responsive Chromium.
The genuine distinct-tab marker passed; exact-head evidence is recorded in
PR #151 comment 7992905197. Suspended tabs and full product wiring remain open.

## C5.3I — financial and maintenance authorization
Convert ten existing tenant actions to the same fixed role and method-bound
opaque authority: expense submission, Fleet review, Finance decision,
payment recording, advance settlement and balance projection; authorized
maintenance start, completion, readiness and reconciliation. No payment
instruction or external financial effect is introduced. Legacy route behavior
remains unchanged. Under candidate authorization, both payment and settlement
serialize on the existing trip/expense locks and the payment relation is
append-only for the restricted write role. Recheck that role lacks UPDATE,
DELETE and TRUNCATE on payments; fail closed on privilege drift instead of
adding a row-lock grant. The candidate balance uses a SELECT-only transaction
and a single statement snapshot coupling trip visibility to the aggregate;
legacy balance locking is unchanged.

Actual TLS tests require a synthetic advance and repayment split, zero
outstanding amount, a separate reimbursement, independent Finance and Fleet
review, read-only scoped balance, maintenance execution and independent
reconciliation, role and foreign-tenant denials, CSRF rejection, durable rows
and exact financial totals. Additional document/definer consumers, rotation,
registration, product UI and C6 remain separate gates. No grant, migration,
hosted action or phase exit authorization.

### C5.3I qualified evidence
Head `9c6bd329567f252dae50a9e49442dea356c13111`: Backend CI #616
(51334572465) and Frontend CI #596 (51334572519) passed. Raw logs confirm
950/950 tests, 53 negative controls, 27 C4 / 28 C5 markers, 36 tenant responsive
checks and frontend responsive Chromium. The mounted expense and maintenance
write marker verified exact financial totals, durable settlements and
maintenance/reconciliation with the unchanged restricted roles. Evidence in
PR #151 comment 7993097107.

## C5.3J — document mutations and audited download
Convert candidate metadata registration/review and file quarantine upload to
the existing method-bound write transaction. Preserve owner and role checks.
The candidate download is an explicit POST /file/download because it writes
an authorization audit record. It requires cookie/version/CSRF preflight,
clean scan state, digest verification, restricted transaction and confirmed
audit commit before bytes. Retain legacy GET behavior only outside candidate
mode; candidate GET remains denied. The inactive cookie client accepts the
new POST blob endpoint without a body and sends the central proof headers.
No new grant or scanner capability. The list remains denied because the
SELECT-only role intentionally cannot query fleet_document_files (including
scan status); no broadened read grant or misleading scan projection.

Actual TLS tests exercise Driver metadata, denied roles/foreign ownership,
invalid MIME signature and CSRF, quarantine, pending download denial, synthetic
trusted offline scanner state, review, clean binary response and durable
same-tenant audit. The synthetic scan outcome qualifies the authorization
path, not malware detection or full file-format screening. No production
scanner, release activation, hosted deployment or phase exit.

### C5.3J qualified evidence (24 December 2026)
Exact head `808f4cc77c02ba84c900dd3f6759cf0c326ee653`: Backend CI
51335815707 and Frontend CI 51335815572 completed successfully. Raw logs
confirm 672/672 backend and 279/279 frontend regressions with zero failures,
cancellations or skips, 27 C4 and 29 C5 distinct markers, 36 tenant responsive
checks and frontend responsive Chromium. The mounted document write and audited
download marker passed. No production scanner or document-list grant is implied.

## C5.3K — browser lifecycle authority revalidation
In the inactive cookie controller, visibility loss and pagehide discard the
public profile and advance the request generation. Hidden pages cannot restore
or invoke protected requests. A previously confirmed session may reopen on
foreground only after a new /me response confirms the exact same authority
and absolute deadline; a changed cookie requires explicit reconciliation.
An interrupted authentication mutation remains locally locked; no automatic
retry or authority adoption. Browser lifecycle listeners are removed on
disposal. Four deterministic tests cover same-session resume, replacement
and changed deadline denial, stale protected responses and interrupted
authentication. The genuine Chromium tab-switch harness additionally exercises
lifecycle loss and server confirmation; dispatched pagehide/pageshow events
test handlers, not a guarantee that BFCache is enabled. A new mandatory
LIFECYCLE_BROWSER marker must pass. Full product wiring and browser termination
or uncertain server commit reconciliation remain open. No runtime grants,
production migration, deployment or phase exit. Exact-head CI pending.

### C5.3K qualified evidence (24 December 2026)
Head `636d781b49d323b3aa54167fc6d5820ab6012723`: Backend CI 51520294308
and Frontend CI 51520293725 passed; raw logs confirm 955/955 regressions,
53 mandatory negative controls, 27 C4 and 30 C5 distinct markers, 36 tenant
responsive checks, frontend responsive Chromium, and the actual new lifecycle
browser marker. PR #151 comment 8022553467 records evidence.

## C5.3L — candidate invited registration and email verification
Use the same existing restricted registration and email challenge routines,
with explicit candidate pool injection and a shared app/fixture mount.
Loopback TLS, trusted request origin/header and no bearer, cookie or session
proof are required. No general runtime grant; candidate role checks also reject
wrong database, unexpected private routine execution, direct data and schema
or database CREATE access. Legacy integration routing remains unchanged.
The candidate cookie controller has fixed invited registration and verification
operations. Valid server responses must confirm pending membership and a
subsequent anonymous /me; unexpected success, uncertainty or stale response
never installs a profile. No role or tenant input, no token persistence.
Four additional controller tests cover the fixed endpoints, role/input denial,
pending approval and false session adoption. Actual TLS witness seeds a
synthetic invitation, exercises wrong proof, origin/cookie denial, temporary
disposable registration/verification ACL drift, one-use claims, distinct email
challenge, password hash, pending membership, login denial and absence of
sessions. The trusted fixture issuer is not real email delivery or qualified
privileged invitation issuance. Full product registration UI and admin
approval integration, restricted consumer conversion, rotation and C6 remain
open. No hosted activation or phase exit. Exact-head CI pending.

### C5.3L first qualification and fixture isolation
Head `a614f9c1d11034f887760cfcb5e73d98f932ba47`: Frontend CI 51530806860
passed 287/287 and responsive Chromium. Backend CI 51530806886 passed
672/672 established regressions and the new
MOUNTED_INVITED_REGISTRATION witness (including both ACL drift denials).
It then failed the existing browser exact-directory assertion: the new
synthetic pending employee was incorrectly seeded in the same admin
organization that expects only its own browser fixture membership.
Keep that assertion unchanged; seed onboarding in a distinct synthetic
organization. The full candidate is not yet qualified.

## C5.3M — exact-source privileged browser session rotation
Retain the two-minute per-account preauth operation fence. The candidate HTTP
begin/complete pair now accepts a current, assured, privileged same-tenant
source only with matching cookie, version and CSRF. A domain-separated
server HMAC binds the operation/token and fresh-or-rotation context to the
exact source credential/version and trusted origin. Complete rejects a
tampered or missing binding, stale proof or presentation as a fresh attempt
before the trusted C4 claim. C4's existing durable rotation source and
atomic finalizer remain authoritative; do not weaken or reimplement them.
New session delivery additionally checks fixed source authority, fresh
version and old source denial. The cookie controller hides prior UI, sends
source proof on both requests, checks the new same-authority profile and
fresh /me, and locks unconfirmed rotation or cancelled assertion rather than
adopting the source automatically. Three additional local tests exercise
proof continuity, scope and unchanged/replaced authority, and cancellation.
A genuine Chromium witness retains the old operation until it expires
(waiting 121 seconds), rotates a genuinely acquired privileged session,
rejects damaged/no-source proof without consuming the assertion, proves a
distinct HttpOnly cookie, denies the old version, and independently verifies
atomic source revocation and unique new digest/version in the database.
The onboarding fixture isolation correction preserves the existing directory
assertion. Exact-head CI required; no hosted deployment, migration, general
runtime grant or Phase 1 exit authorization.

### C5.3M qualification
Exact head `47beaf4eb070a969754d1df446f088cb45d1bae3`:
Frontend CI 51531752755 passed 290/290 and responsive Chromium; backend
CI 51531752806 passed 672/672, 53 mandatory negative controls, 27 C4
and 32 C5 verified markers, and 36 tenant responsive checks. Both new
MOUNTED_INVITED_REGISTRATION and PRIVILEGED_ROTATION_BROWSER witnesses
passed. No skipped/cancelled regressions; no hosted activation.

## C5.3N — disposable App authentication composition
The explicit candidate build flag `VITE_FMR_C5_COOKIE_CANDIDATE=1`
requires tenant mode, same-origin HTTPS loopback and no API base override.
An invalid opt-in blocks all authentication, and an opted-in build cannot
use the legacy API adapter. The existing React App and role workspace now
use a single in-memory controller, route by the confirmed server profile,
unmount the protected tree at a session-generation change, and use its
fixed JSON business adapter. Public forms implement invited registration,
verification, driver password authentication, explicit privileged passkey
authentication, password recovery/reset, and confirmed logout. Privileged
users can explicitly renew their session through the existing C5.3M
rotation path; no automatic password-only fallback. Pending and uncertain
outcomes never render a protected workspace. Unconverted dedicated
membership/lifecycle/history, invitation-management/acceptance and
binary-document controls remain unavailable in the candidate only; default
legacy routing is unchanged. The candidate UI is not a hosted build.
The browser test builds the actual App, uses a synthetic loopback TLS
contract server and real Chromium to verify role routing, ignored stale
bearer storage, HttpOnly cookie delivery, exact logout proof, rate-limit
feedback, recovery and registration/verification forms. It is separate
from C5.3M's real DB/passkey witness; it does not qualify the restricted
consumers or replace C6's end-to-end independent review. Exact-head CI
required. B5 NO-GO, AUTH14 and release constraints stay unchanged.

### C5.3N frontend qualification and compatibility correction
Exact head `17b04cdbae33d0be2cc80c091f0d6275fd530067`: frontend CI
51533660601 passed 292/292, existing responsive Chromium, and
FMR_CANDIDATE_UI_BROWSER_VERIFIED. The UI contract witness passed.
Review identified a compatibility gap: password fields inherited a
72-character input ceiling although recovery Argon2id supports longer
credentials. Preserve bcrypt's 72-UTF-8-byte registration boundary,
permit full recovery-compatible login and rotation, and validate reset's
15–256 code-point/1024-byte policy. Regression and Chromium witnesses
exercise passwords beyond 72 bytes. This does not change backend policy.

## C5.3O — genuine App, database and authenticator witness
Build the actual candidate App into a separately named runner-temp directory
without overwriting the ordinary tenant preview build. The strictly
disposable C5 HTTPS harness serves only the fixed App routes and compiled
assets, then enrolls a separate virtual authenticator via the existing trusted
fixture enrollment mechanism. The real React sign-in form must complete
a genuine privileged WebAuthn assertion and open the actual admin workspace;
no privileged password-only fallback. The same App must subsequently sign
in a separate Driver via a recovery-compatible password, exercise wrong-role
navigation, require a real HttpOnly/Secure session confirmed by /me, and
confirm server logout for both. The independent database observer checks
both accounts' exact session counts, credential kind, digest and revocation.
This does not shorten the prior rotation fence or modify the prior witness.
Exact-head CI required. Restricted membership/definer consumers, actual
privileged invitation issuance, production governance and final C6 remain
open; no merge or hosted activation, B5 NO-GO and AUTH14 unchanged.

### C5.3O genuine App correction
Head `1a3fdc3818d842e04b07f13fcdba1ca43a3db488`: frontend CI 51534424221
293/293 and mounted App Chromium contract passed. Backend 51534424214
passed all 672 established regressions, 53 mandatory negative controls,
tenant-responsive checks and mounted onboarding/recovery witnesses.
The actual App achieved WebAuthn administrator login, wrong-role routing,
confirmed admin logout, and Driver login/role routing, but the final Driver
logout did not reach the login form within the browser deadline. A local
business GET still draining its Web Locks callback can conflict with an
immediate exclusive cookie mutation; the same-controller drain is now
bounded to five seconds, with prior protected state hidden and generation
advanced before waiting. External controller contention remains non-waiting
and fail-closed. No retry or relaxation of server logout confirmation.
Two deterministic local tests exercise same-controller drain and invalidation.
The genuine browser witness retains its original immediate logout acceptance
and logs only safe state on failure. Exact-head requalification required.

### C5.3O independent qualification
Exact head `4effe5ab306c3f6e91325167aa0909c2cf0d8e13`: Backend CI
51536018414 passed 672/672, 53 mandatory negative controls, 27 C4 + 33 C5
markers, 36 tenant-responsive checks, including PRODUCT_APP_BROWSER.
Frontend CI 51536018405 passed 295/295, responsive Chromium and mounted
App contract. Both genuine App administrator and Driver login and immediate
logout are qualified, with independent database revocation confirmation.

## C5.3P — restricted invitation issuance, delivery and membership approval
Install only in the attested disposable DB. The two new isolated CI executor
logins and three NOLOGIN owners receive fixed routines/columns only; the
general runtime and legacy grants remain unchanged. Each function invokes
the same locked privileged session predicate using the exact session version,
digest, identity, tenant, membership and fixed admin role and rechecks before
success. The dedicated executor cannot read invitation credentials or audit
rows directly. A candidate-only deferred foreign key prevents an invitation
from committing without its encrypted outbox entry; only its issuing
transaction can enqueue. The public registration and verification routines
remain the previously verified limited executors. The existing membership
decision semantics and audit record are preserved, including rejection,
pending-only checks, no self/foreign/admin decisions and account verification
before approval. Dedicated HTTP consumers use one method-bound opaque grant,
bounded DB locks and exact result validation; no retry on unknown outcome,
no returned invitation secret and no provider delivery. Ordinary legacy
surface unchanged. Candidate App advertises only configured capabilities,
uses fixed cookie invitation and decision calls, validates exact authority
and keeps the nonsecret membership reconciliation marker until outcome
confirmed. The actual App browser must create an invitation and approve a
pending synthetic member, checked independently in PostgreSQL. The mounted
TLS witness additionally proves atomic outbox, privilege drift denials,
cross-tenant denial, verification required, duplicate denial, approval,
rejection and subsequent Driver login/logout. Exact-head CI required.
Invitation list/revoke/renew, existing-identity acceptance, lifecycle and
restricted history/audit readers remain closed, as does binary document UI.
B5 NO-GO/AUTH14 and release restrictions unchanged.

### C5.3P preliminary qualification and responsive witness correction
Head `039203e56102fe03a6d8d631cc3ca2a3fea240e4`: frontend CI
51537406388 passed 298/298, responsive Chromium and the candidate App
contract. Backend CI 51537406754 passed the complete established regression
suite, restricted capability installation, independent restricted invitation
and approval witness (including drift denial, encrypted outbox, registration,
verification, approval, rejection and actual session issuance/logout).
The genuine App browser reached the invitation queued confirmation but the
pending-applications action failed because compact navigation is mounted
only after opening the Menu drawer. The corrected witness explicitly opens
that drawer when present and waits for the precisely titled enabled
navigation button; the employee selection, approval, audit and DB assertions
remain mandatory. Do not treat this head as fully qualified.

## C6 — Phase 1 integration and boundary verification
Use the same disposable composition, independent PostgreSQL observer and
real Chromium virtual authenticator. Extend the actual App witness to
separate Fleet Manager and Finance Manager passkey accounts and exact
wrong-role routing/logout; retain Administrator and Driver acceptance and
the existing 121-second privileged rotation fence. The trusted local fixture
inbox observes only the exact newly issued synthetic invitation and committed
encrypted outbox, issues the separate verification challenge through the
existing dedicated issuer, and makes proof available to the browser via
mode-0600 atomically written runner-temp files, outside the HTTP application.
Exercise actual App registration, email verification and pending-membership
sign-in denial; independently check the password hash, verified identity,
tenant membership and absence of a session. The existing dedicated mounted
witness still proves approval followed by successful sign-in and rejection
denial. Also exercise actual App password recovery/reset with a separate
trusted synthetic inbox, prove the old password and existing cookie are
invalid and the new long password signs in and logs out. No provider sends
or production mailbox is involved. Require exact session counts, independent
revocation/digest observations and no lingering admission lease. Explicitly
deny the excluded invitation list/revoke/renew/acceptance, lifecycle and
history operations even for the assured configured administrator.

C6 must pass every existing test and mandatory witness, including the new
all-role/recovery, invited registration, restricted onboarding and excluded
consumer markers. No Phase 1 acceptance, merge or live activation on the
strength of local syntax checks alone. The engineering scope is a
disposable secure functional authentication candidate; release governance
still requires operational MFA bootstrap, a real approved delivery process,
production password blocklist/KDF sizing, admission/proxy calibration, and
explicit authority to adopt the candidate. Phase 2 administration and later
role features are not deemed complete, nor are the restricted lifecycle,
history and invitation management consumers enabled. Preserve 53 mandatory
negative controls, tenant isolation, runtime grants, B5 NO-GO/AUTH14, and
existing branch hygiene.


## C7/C8 — Browser recovery admission scheduling (25 December 2026)
Diagnostic-only C7 head `0a70d4bcffdc9bc636a75a47c3222cd1cb819d5a`:
Frontend CI 51550970826 passed 298/298 and mounted Chromium; Backend CI
51550970833 passed all 672/672 regression tests (45 suites), private/locked
assurance and mounted recovery revocation/onboarding. The actual App recovery
confirmation was throttled (diagnostics: throttled=true, rejected=false,
unconfirmed=false). Static tracing indicates the shared loopback IP budget
was consumed by the preceding HTTP and browser scenarios; the original
failed bucket was not independently observed. Phase 1 remains unaccepted.

C8 inserts a read-only, bounded admission-window boundary between the
mounted HTTP scenario and browser launch. Observe aggregate lease count,
active bucket count, IP attempts and remaining lifetime using PostgreSQL
clock time. Require zero leases throughout and no unexpired buckets before
starting Chromium. Expiry is natural: do not clear or rewrite budgets,
rotate the HMAC key, spoof source IP, loosen thresholds, skip assertions or
change runtime grants. The browser's existing 270-second timeout starts only
after the boundary; the 121-second rotation fence remains unchanged.
Require the new ADM06D2C5_ADMISSION_WINDOW_EXPIRED_VERIFIED marker along
with every existing C4/C5 marker and all regression/negative controls.
This scheduling correction may add up to five minutes to disposable CI;
activation and acceptance still require exact-head CI and review.
B5 NO-GO/AUTH14 and all release constraints remain unchanged.
