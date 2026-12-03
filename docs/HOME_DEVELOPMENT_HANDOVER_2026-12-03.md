# Home development handover — 3 December 2026

This is an interim repository checkpoint, not a release authorization. The office Mac remains browser-only. Home Windows working tree, local PostgreSQL and root .env have not been inspected or modified by this session.

## Verified baseline at time of writing
- master: 59f9ae394790ac0fb4f784f136c98741301d09fb, PR 16 merged.
- Master backend run 47048730004 passed; frontend run 47048730025 passed on attempt 2.
- PR 17 fuel approval head 6df363f0393968c23e3af7771477b4bf8ef2640b: backend 47048862034 and frontend 47048862080 passed; code-scanning check not reported at last inspection. Do not assume scan passed.
- First frontend attempts timed out during ChromeDriver POST /session; lint, production build, 205 regression tests and audits passed. Retries retained mandatory Chromium assertions.
- Trip planning candidate branches from PR 17. Review dependent PR only after PR 17 is verified/merged. Check live GitHub state before using this historical checkpoint.

## Home laptop safety
1. Open PowerShell in existing repository. Inspect git status --short, git branch --show-current, git log -1 --oneline.
2. Preserve any uncommitted/untracked local files, especially .env, .vscode and old migrations. Do not reset, clean, force checkout or copy staging secrets. Do not commit .env.
3. Back up home PostgreSQL using pg_dump with the actual local database name and confirm pg_restore --list reads the custom-format archive. Restore into an isolated test database and verify schema/data counts before applying changes to the home development database. Never use staging DATABASE_URL for local tests.
4. git fetch origin; inspect git log --oneline HEAD..origin/master and git status. Only if on clean master (existing untracked files nonconflicting) use git pull --ff-only origin master. Stop on divergence or conflicts.
5. Confirm supported Node and PostgreSQL 16 versions; install locked dependencies using npm ci --prefix backend and npm ci --include=dev --prefix frontend.
6. Verify local database identity and migration history; use repository migration runner only with its allowed isolated test database and actual documented env configuration. Never alter old migration checksums. Do not apply 0005+ to staging or infer ownership.
7. Execute backend npm run test:all --prefix backend only after isolated local test database configuration/provisioning; frontend npm run lint/test/build according to package scripts. Check GitHub CI and staging readiness independently.

## Remaining release gates
Trip financial authorization, dispatch/execution, expenses, documents and communications; scoped login/session token separation and legacy-route rejection; tenant route and UI integration; explicit ownership mapping/backfill, NOT NULL/tenant constraints, RLS/nonowner runtime grants; backup/restore rehearsals and acceptance tests. Current new tenant services remain unmounted. Existing legacy routes are not tenant-safe; no customer tenant activation. Keep staging unchanged until explicit approval and verified deployment procedure.

## Candidate update
PR 18 initial backend CI passed; frontend failed at maintenance budget handoff (not browser initialization). Candidate now includes atomic workspace navigation and trip authorization/dispatch migration 0014. Await new CI; master still 59f9ae3 and PR 17 scan unavailable. Do not merge dependent branch until predecessor gate resolved. No home or staging database writes.

## Driver expense requirement and candidate execution increment
Commit 22bfa41 passed both CI pipelines (47054122563/47054122589). Subsequent candidate 0015 implements departure acknowledgement, return reporting, Fleet completion, safety interruption and monetary advance/reimbursement approvals. Await new CI. Approval is not payment. Keep staging unchanged and retain roadmap: trip settlement, independent documents, communications, authentication/tenant cutover, validation and home synchronization. PR 17 scan remains unreported; master unchanged at 59f9ae3 at this checkpoint.

## Settlement checkpoint
Commit 2d951fc passed backend 47057517990 and frontend 47057518077. Candidate 0016 records external payments and advance settlement; new CI not yet verified. PR 17 scan still unreported; master 59f9ae3. Continue independent vehicle/driver documents and communications after settlement verification. No staging/home changes.

## Document register checkpoint
Settlement commit 9519d1c passed backend 47058864851 and frontend 47058864827. Candidate 0017 adds separate vehicle/driver metadata registers and review, not file upload. Await CI. Secure document bytes and internal communications remain next; PR 17 scan unreported and master 59f9ae3 unchanged.

## Document quarantine checkpoint
Commit d19b7d6 passed frontend 47060660492 and backend 47060660535. Candidate 0018 adds bounded private byte quarantine and clean-only audited download service, with synthetic scanner tests. Real scanner, production storage/retention and HTTP integration remain release gates. Await candidate CI; PR 17 scan unreported, master 59f9ae3 unchanged. Next internal communications then tenant authentication/authorization integration.

## Isolation integration checkpoint
Candidate adds opt-in nonproduction organization login and profile/logout API, separate JWT audience/issuer, legacy middleware rejection of scoped token and session (compatible with pre-0006 schema), actual HTTP regression test, and startup-only Chromium timeout 60s with version diagnostics. No operational routes or frontend connection yet. Legacy login remains available in development; mixed-mode is not a production security boundary. Next disable all global APIs in tenant-only app mode, implement scoped operational HTTP routes and RLS with a nonowner role. Keep staging unchanged. Prior candidate bfe7896 passed backend 47061683357 and frontend 47061683324. Code scan remains unreported.

## Operational HTTP integration checkpoint
228dd2f passed backend 47069344017 and frontend 47069344054. Candidate now adds TENANT_ONLY_MODE=true (nonproduction only), no legacy business routes mounted, scoped operational vehicle/driver/assignment/trip/expense HTTP APIs, live-session preflight and activity refresh, and mandatory real HTTP/PostgreSQL multi-role workflow test. Mixed mode remains only for legacy regression compatibility. No production activation, UI wiring, RLS or ownership migration yet. Await new CI. PR 17 scan still unreported and master unchanged.

## Database isolation checkpoint
7bc432b passed backend 47071830854 and frontend 47071830832, including real HTTP multi-role workflow. Candidate migration 0019 enables restrictive tenant RLS policies on 21 operational tables. Mandatory nonowner probe tests missing context, cross-tenant reads, writes, deletes, ownership reassignment and transaction context reset. CI provisions a NOLOGIN NOBYPASSRLS probe role; fixture grants are transactional and rolled back. For home integration tests only, a PostgreSQL administrator must create fleet_master_rls_probe NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB and grant it to the dedicated local test database owner (never to a production role). Do not grant this role in staging. Test command npm run test:integration:rls --prefix backend. Existing tests and legacy app use the schema owner, which bypasses RLS; production runtime role and authentication/bootstrap least privilege still need design, grants and full HTTP verification under a real nonowner connection. RLS is defense against missing tenant predicates, not a boundary against arbitrary SQL capable of changing context. Users, organizations, memberships and sessions intentionally remain outside these operational policies pending a separate auth design. No staging/home modifications. Await CI. PR17 scan unreported, master unchanged.

## Restricted operational transactions
3e71e41 passed backend 47073369883 and frontend 47073369886. Candidate tenant-only mode switches each authorized transaction to fixed NOLOGIN fleet_master_operations, verifies nonowner/non-bypass role and RLS coverage, resets role before live authority recheck, verifies context unchanged and checks COMMIT result. CI provisions role/grants separately. Mandatory HTTP suite now includes actual nonowner execution and unscoped query/foreign update checks. Local setup requires administrator-created role and schema-owner execution of backend/database/privileges/tenant-operations.sql against dedicated test DB only. This is transitional SET LOCAL ROLE, not a genuinely independent least-privilege connection; login/authority preflight still use schema owner and role reset is possible via arbitrary SQL. Narrow user firstname and membership employee_id UPDATE grants support FOR SHARE; separate auth privilege design and runtime login still required. No maintenance/fuel/document API grants yet; no production activation. Await CI. Master unchanged, PR17/18 unmerged.

## First connected frontend checkpoint
26269c2 passed backend 47074370009 and frontend 47074370057. Candidate adds VITE_TENANT_ONLY_MODE=true integration build, explicit organization login, shared dashboard shell/navigation, real tenant vehicle/driver directories, registration/assignment, trip creation/approval/dispatch/return/completion, driver advance/reimbursement submission, Fleet endorsement and Finance decision/external payment recording. This is a connected integration workspace using existing components, not a full replacement of every legacy UI panel. Unsupported sections remain explicitly unavailable; pagination beyond first 100, settlement UI, maintenance/fuel/documents/communications integration, browser end-to-end against real server, independent runtime credentials and production cutover remain pending. Default legacy frontend unchanged; opt-in build matches TENANT_ONLY_MODE=true. Await CI. Master and staging unchanged.

## Browser-to-database acceptance checkpoint
646844d passed backend 47075374740/frontend 47075374749. Candidate adds mandatory real Chromium workflow under tenant-only mode using actual Express production frontend serving and PostgreSQL isolated fixtures, no mocked APIs. Covers organization login, vehicle registration/custody, trip creation/submission, Finance approval, Fleet dispatch, Driver departure and reimbursement, Fleet/Finance review, external payment record, return/completion and foreign organization empty registers. Independent DB assertions verify payment, status and odometer; fixtures cleaned. CI builds tenant frontend before test:all. Home test: build frontend with VITE_TENANT_ONLY_MODE=true; provision local restricted role/grants; run npm run test:browser:tenant --prefix backend with Chrome/ChromeDriver and Python 3 available. Await CI; no claim browser workflow passed until new CI completes. Staging/master unchanged.

## Maintenance and fuel integration candidate
Master eb41e79 passed post-merge backend 47076984282 and frontend 47076984388. Candidate adds tenant-authorized maintenance and fuel routes, restricted operational grants, dashboard sections with persisted budget and maintenance operations, and extends mandatory real HTTP workflow with preapproval denial, safety withdrawal, repair completion/readiness, financial reconciliation, fuel submission/approval and cross-tenant denial. Await CI. Fuel allocation UI limited to first 100 vehicles and no edit/supersession; maintenance payments not implemented. Real browser coverage of new panels pending. No staging migration or deployment changes.
