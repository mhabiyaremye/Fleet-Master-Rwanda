# ADM-06D.2C.4 — private completion storage checkpoint

Scope: disposable PostgreSQL only. This checkpoint adds private receipt storage
bound to an exact claimed operation and session identifier. It does not create
sessions, authorize a request, install a finalizer, or expose any route. No
existing login receives additional privileges. The storage is not an assurance
decision and its foreign keys alone do not prove that a session belongs to the
claim's account or tenant.

The remaining finalizer must recheck authoritative account, organization,
membership, credential and generation bindings under locks, including the
session digest/version and strictly increasing counter. Session creation,
counter mutation, claim consumption, assurance and receipt persistence must
commit together. Existing session readers and password-only privileged
issuance must not be enabled as part of this checkpoint. C.5 consumer
enforcement remains a separate gate. Uncertain outcomes must fail closed;
any permitted read-only reconciliation requires its own exact identity,
time and authority checks. No raw credentials belong in this record or logs.

The CI schema audit checks the foreign key and uniqueness inventory, NOLOGIN
owner flags and absence of effective receipt access for non-superuser logins.
It is not a behavioral witness of complete finalization or an exhaustive
audit of all other database privileges.

## Repository hygiene checkpoint

At review time, master and the C.4 development branch are retained. PR #123
is an open governance proposal; its branch is not obsolete. The old Codespace
branch and the G3-04A feature branch diverge from master. A squash merge can
leave commit ancestry divergent even when changes are present. Reconcile
their unique changes before any deletion. Do not modify or delete them
during C.4. Keep this checkpoint within PR #129, without a separate PR.

Production release gates and B5 NO-GO remain unchanged.

## Database finalizer candidate

The subsequent candidate adds a dedicated NOLOGIN execute-only role and a
separate NOLOGIN routine owner. The routine rechecks the claim, exact tenant
authority, credential/key, four generations, current counter and expiration,
and writes the session, counter, consumed timestamp, receipt and assurance in
one transaction. The SQL witness uses synthetic trusted-evidence fields in a
rolled-back fixture, not a real browser assertion or committed login. No login
assignment is made. This is not an accepted finalizer or a complete C.4.
The trusted verifier adapter, genuine browser-to-finalizer test, uncertainty
reconciliation, concurrent/expiry/ABA and failure-at-each-write witnesses,
network deadline and consumer gates remain open. No raw credentials returned.

## Browser-to-session and reconciliation candidate

The disposable composition owns its assertion verifier and holds the existing
admission lease through finalization and any reconciliation. Only the exact
trusted claim snapshot and verified counter reach the atomic finalizer. A
separate execute-only reconciliation role has a read-only NOLOGIN owner. The
receipt check is one consistent database statement checking exact identities,
current authority and generations, receipt age, live session, assurance and
counter. Uncertain COMMIT discards the original connection; there is at most
one reconciliation attempt, no mutation retry, and no raw credential delivery
if the outcome or admission release is not confirmed. Test pool connection and
query timeouts are bounded; complete production network deadline handling is
not accepted by this checkpoint.

The existing Chromium registration/assertion harness retains its original
behavior by default. New C4 tests cover acknowledged commit, committed lost
acknowledgement, rolled back acknowledgement, unavailable and mismatched
reconciliation. Cookie delivery is confined to a loopback witness; there is
no business authorization route. Receipt fixtures are retained to disposable
database teardown. Password and enrollment are still synthetic server-side
fixture inputs, not the full administrator login UI. Concurrent claim races,
expiry/ABA, per-write injected failures, rotation, process loss and all C5
consumer gates still require review. No production grants, deployment, merge
or B5 change. CI evidence is pending for this candidate.

## Acceptance checkpoint — 16 December 2026

Backend CI #527 and Frontend CI #507 passed at 0c4211bec91a1ef8d71baf5d7e008703b84825d8.
The raw backend log contained all 10 C4 markers, 19 C2/C3 markers and 53
mandatory negative-control executions with the existing suite counts retained.
The three browser test cases cover five scenarios. This is scoped evidence,
not complete mandatory privileged MFA consumer enforcement.

The next candidate adds failure-injection witnesses at all five finalizer
writes and a real PostgreSQL lock-contention rollback test on an inert fixture.
The injection function and triggers exist only inside a rolled-back disposable
SQL transaction; no grant or production migration is added. New CI evidence
is pending. This does not yet establish concurrent finalizer races, expiry
during authority locking, all authority-generation changes, session rotation
or process-loss behavior. C5 consumer enforcement and release gates remain open.

Additional rollback-only fixture checks cover an expired claim and restored account, membership and credential authority. Each requires denial with unchanged session, counter, claim consumption, receipt and assurance state. Organization generation changes, concurrent finalizer races, expiry during a lock wait, rotation and process loss remain outstanding; these checks do not establish complete C4 acceptance. CI verification pending.

The concurrent browser fixture submits the same genuine assertion twice in
the local HTTPS harness, requires one successful response and one denial,
and independently checks one finalizer invocation, one stored session and
no reconciliation on acknowledged commit. This is a same-claim service-level
race witness, not a different-claim or multi-replica finalizer acceptance.
CI pending. Session rotation, process loss, organization generation change
and expiry during lock acquisition remain explicit gaps. Rotation is not
introduced without a trusted prior-session binding contract.

## Closure review checkpoint

Verified base of this checkpoint: 3ec85a70dbe879eb4afe63889fba58f0ac4514d6,
Backend CI #529 and Frontend CI #509 successful; independently observed 14
C4 markers, 19 C2/C3 markers, and 53 mandatory negative controls. The current
candidate adds restored organization authority to the rollback-only fixture
and a fresh service instance after a committed but undelivered browser
session. The latter requires old claim replay denial and no second issuance;
it does not simulate actual OS process death. Both new markers require CI.

Full C4 closure remains NO-GO until the agreed exact-head review covers
prior-session binding/rotation (not implemented), distinct-claim concurrency,
expiry during blocking lock acquisition, and actual process-loss scope.
Do not count a same-claim replay test as any of those. C5 consumer enforcement
and production release remain separate. No merge authorization inferred.

Backend CI #530 and Frontend CI #510 passed at c6f5e80121719fb1d56b6f0225a31f37ebc05c3f; raw backend logs confirmed 15 C4 markers and 53 mandatory controls. The next candidate adds two PostgreSQL contention witnesses after the existing regression suite, seeded by the existing disposable CI administrator without any new grants. Two deliberately synthetic claims compete for the same counter, with one committed outcome expected. A separate witness requires an observed lock wait before expiry, releases the lock after expiry, and requires no session or counter change. These are not browser proof or real-world attacker simulations; the fixture digests have no deliverable token. CI pending. Prior-session binding/rotation and actual process death remain separate outstanding gates.

## Worker-loss and rotation review

The new worker-loss witness kills only its own disposable Node child, before
and after a real commit of an inert organization display-name update. A fresh
transaction independently checks that the row lock is released and the expected
state is durable. No PostgreSQL backend termination, credential issuance,
production access or secret recovery is involved. This is actual worker death
at the transaction boundary, not full authentication-process-loss acceptance.
CI pending.

Existing opaque-session rotation binds an exact previous credential digest and
version, and only replaces a session belonging to the freshly verified account.
The C4 finalizer cannot simply call that repository: doing so would create a
second transaction. Rotation must bind the trusted prior session to the claim,
lock and validate the exact previous session after the authority locks, then
revoke it atomically with all five finalization writes. Reconciliation must
also confirm any required revocation. Missing, stale or mismatched prior-session
identity must not silently convert rotation into fresh issuance. A same-tenant
rotation contract should be explicitly reviewed before expanding the disposable
finalizer owner's write permissions. No such permission change is made here.

## Regression registration correction

Backend CI #532 and #533 failed at the mandatory suite-registration check:
"Mandatory integration suite not reachable: adm-06d2c4-contention". Neither
run reached the contention or new worker-loss tests. Register the suite in
package.json and append it to test:legacy; remove the separate workflow
invocation to prevent double execution. Preserve the registration check,
existing suites and all acceptance markers. CI verification is pending.
Backend #531 and Frontend #511 passed at a6e6d087798518e647dd63b0c2b041f3786481ee.
No finalizer or runtime permission changes in this correction.

## Same-tenant rotation candidate

A separate internal prior-session argument is validated and reduced to its
credential digest and version. The disposable issuer binds the prior session
ID/digest/version to the password-checked claim in the same transaction.
The finalizer locks the exact prior session after account, membership,
organization, credential and claim, rechecks its live status after blocking
locks, and revokes it in the same transaction as the new session, counter,
consumption, assurance and receipt. No fallback to fresh issuance when a
bound prior session is missing, expired or revoked. Reconciliation requires
the exact prior revocation at the recorded completion instant. Only the
existing disposable NOLOGIN finalizer owner receives narrow additional session
column privileges; the dedicated disposable issuer receives one execute grant.
No general runtime permissions, live route or production migration change.

Four additional Chromium harness scenarios cover acknowledged rotation,
committed acknowledgement loss, rollback acknowledgement loss and prior logout.
An unrelated session is preserved in each. Prior context is supplied by the
trusted loopback fixture, not a client body or an activated application route.
CI pending. Cross-account/tenant negative witnesses, full authentication
process-loss and end-to-end C5 enforcement remain acceptance gaps; do not
infer closure or deployment readiness from the candidate.
## Rotation scope rejection candidate — 22 December 2026

Added disposable PostgreSQL witnesses for cross-account and
cross-organization rotation rejection, with a valid same-account,
same-organization issuance as a positive control.

Independent database-state assertions verify that rejected operations
leave existing sessions unchanged and create no preauthentication
operation, completion receipt or session assurance record.

The mandatory CI marker is
ADM06D2C4_ROTATION_SCOPE_DENIAL_VERIFIED.

Exact-head CI verification is pending. No production authentication
route, runtime privilege, deployment or B5 release gate was changed.

## Rotation scope CI verification

Backend and frontend CI passed at commit
80cc6a1236ce1549069fc9a41b63a7c5e7e16ec5.

The backend passed 670 tests and the frontend
passed 266 tests, for a total of 936 tests.
The mandatory rotation scope denial marker was verified.

## Authentication process-loss candidate

Added disposable authentication worker tests that
interrupt genuine assertion finalization immediately
before and after PostgreSQL COMMIT.

The tests require:

- No persisted session before commit.
- An exact persisted session after commit.
- No browser session cookie in either scenario.
- Replay denial through a fresh service instance.
- Preservation of retained admission leases.
- Independent database outcome verification.

The mandatory CI evidence marker is
ADM06D2C4_AUTH_PROCESS_LOSS_VERIFIED.

CI verification of this candidate is pending.
No production routes, runtime privileges, database
migrations or deployment settings were changed.
C5 consumer enforcement and B5 NO-GO remain unchanged.

## Authentication process-loss exact-head verification — 23 December 2026

Independent inspection of GitHub Actions logs for
457801c9bb804696b44a07b5aad8118e956f6214 confirmed Backend CI run
51064840332 (job 157670143774) and Frontend CI run 51064840346
(job 157670143717) succeeded. The mandatory regression summaries report
671 backend and 266 frontend tests passed (937 total), zero failures,
zero cancelled, zero skipped and zero TODO. The backend log contains
53 mandatory negative-control executions and 24 distinct C4 verification
markers, including ADM06D2C4_AUTH_PROCESS_LOSS_VERIFIED.

The verified worker-loss test covers fresh issuance before and after the
atomic commit boundary. It does not by itself establish worker loss during
prior-session rotation.

## Combined rotation and authentication worker-loss candidate

Extend the existing genuine Chromium assertion/Node worker-loss witness
to both sides of the commit boundary with an exact bound prior session.
An interrupted uncommitted rotation must preserve the prior session exactly,
create no replacement session, and leave the counter unchanged. An interrupted
committed rotation must revoke only the bound prior session at the replacement
session's creation instant and persist exactly one replacement, its matching
counter, and independently reconciled receipt/assurance. An unrelated session
must remain unchanged in both scenarios. Neither scenario may deliver a
session cookie or permit old-claim replay through a fresh service instance.

The existing fresh-issuance worker-loss scenarios and their retained-lease
assertions are preserved. Between fixture groups, the test explicitly clears
only the exact two leases observed after the known test child processes were
killed and their outcomes independently verified, requiring the complete lease
inventory to match. This avoids conflating last-scenario replay denial with
admission-capacity exhaustion. It is a disposable fixture reset, not an
automatic runtime reclamation mechanism or a production permission change.

The existing mandatory marker remains required after all four scenarios;
the additional mandatory CI marker is
ADM06D2C4_ROTATION_PROCESS_LOSS_VERIFIED. Exact-head CI is pending.
No route activation, production migrations, general runtime privileges,
hosted deployment, merge or B5 change. Production network deadlines,
safe recovery of retained leases under real replica uncertainty, and C5
consumer enforcement remain separate unresolved release concerns.

## Combined worker-loss and rotation exact-head verification

Backend CI run 51256715995 (job 158328846250) and Frontend CI run
51256715996 (job 158328846406) passed at
9dc3a47e4982fec712430b2d426258fe3316a77e.
Independent raw logs confirmed 671 backend and 266 frontend tests passed
(937 total), zero failures, cancelled, skipped or TODO; all 53 mandatory
negative-control executions and 25 distinct C4 verification markers,
including both AUTH_PROCESS_LOSS and ROTATION_PROCESS_LOSS. Chromium
responsive checks also passed. No production permission or route was changed.

## Exact runtime completion routine-inventory candidate

The setup-time audit requires that each dedicated completion executor can
execute only its intended fmr_mfa routine. The service connection guard
previously checked the required routine, the opposite completion routine,
effective identity, inheritance and relation privileges, but did not reject
a grant of a third fmr_mfa routine after installation.

Check the complete effective executable routine inventory in fmr_mfa at
both finalization and read-only reconciliation, retaining all existing checks.
Exercise real disposable PostgreSQL privilege drift by temporarily granting
the existing unrelated claim-identity routine to each dedicated executor
separately, verifying the changed capability and restoring it in a finally
block. The fixture uses the existing disposable bootstrap administrator,
never the general runtime role, and requires the grant to be absent before
and after mutation. The unexpected function is not invoked.

The genuine browser assertion finalizer-drift case requires generic unavailable,
no finalizer invocation, no new session or counter change, unconsumed claimed
operation, no receipt or assurance, no cookie and old-claim replay denial.
The reconciliation-drift case loses the acknowledgment of a real commit,
requires the runtime guard to reject reconciliation before invoking its
routine, preserves the exact durable committed outcome and denies cookie
delivery and replay. A positive committed-acknowledgment-loss case after
revocation confirms the baseline capabilities work again.

Mandatory CI marker: ADM06D2C4_RUNTIME_ROUTINE_DRIFT_DENIED_VERIFIED.
Exact-head CI is pending. This is a scoped fmr_mfa capability check, not a
full cluster privilege assessment. Temporary test mutations restore the
original grants; no production permission, live route, release gate or B5
change.

## Runtime routine-inventory exact-head verification — 23 December 2026

Backend CI run 51257885387 (job 158332628646) and Frontend CI run
51257885338 (job 158332628511) passed at
ff0b8e5848bc5631d0bb02183a9228bf65d8d69c. Independent raw CI logs report
672 backend + 266 frontend = 938 passing tests with zero failed, cancelled,
skipped or TODO, 53 mandatory negative-control executions and 26 distinct C4
verification markers including ADM06D2C4_RUNTIME_ROUTINE_DRIFT_DENIED_VERIFIED.
The Chromium responsive checks passed.

## Exact-head review correction — independent browser cookie-store witness

The previous test-only session witness returned 403 on an incomplete result
without inspecting whether a cookie was sent. A JavaScript document.cookie
check also cannot see HttpOnly cookies. Therefore that denial alone was not
an independent absence witness.

The loopback witness now inspects actual incoming completion cookies before
the replay attempt: an unexpected cookie in a denied or unresolved result
returns a distinct failure, and a successful result requires exactly its
original credential. After replay, WebDriver independently reads the real
browser cookie store for every completion scenario, requires exactly one
completion cookie on success with Secure, HttpOnly, SameSite Strict and
Path=/, and requires none on denial/unavailability. No cookie values are
printed or returned in evidence. Existing assertion, DB, replay and browser
storage checks remain. Earlier enrollment/assertion-only callers retain
their original behavior.

The Node completion harness requires the browser's exact cookie-store marker
for each case; the complete backend suite requires
ADM06D2C4_BROWSER_COOKIE_STORE_VERIFIED. Exact-head CI pending.
This is a test/evidence-only correction, not a production cookie or route
change. No deployment, privileges, merge or B5 release gate changed.
