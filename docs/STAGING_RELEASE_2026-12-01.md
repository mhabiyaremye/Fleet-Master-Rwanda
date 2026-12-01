# Protected staging release candidate — 2026-12-01

**Candidate:** `49345f70d98bca9a8d520ed40bc6d90cfc5d3198`  
**Status:** independently CI-verified; deployment and browser acceptance pending. This is a staging candidate for the existing Administrator and Fleet Manager workspaces, not a production or customer rollout approval.

## Evidence

- [Frontend CI 46639926046](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46639926046): locked installation, lint, 108/108 regression tests (0 failed, cancelled or skipped), production build succeeded.
- [Backend CI 46639926033](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46639926033): isolated PostgreSQL setup and 178/178 regression tests (0 failed, cancelled or skipped). Breakdown: 73 unit, 3 migrations, 7 assignment, 38 maintenance, 11 administration, 6 email identity, 14 maintenance API, 26 authentication API.
- Production entry JS: 243.53 kB (78.06 kB gzip); entry CSS: 13.03 kB (3.00 kB gzip). Fleet-specific CSS: 21.40 kB (3.44 kB gzip). Administrator and Fleet Manager code are split into on-demand chunks. These measurements are build artifacts, not network or interaction benchmarks.
- Compared with the previously verified staging commit `27c33bed711cc666118a1ceb701b0f0532707eaf`, all four authoritative SQL migrations, the migration runner, migration connection and validation modules, and the application database configuration retain identical Git blob IDs. No migration is required for this candidate against an already correctly migrated staging schema.
- No live Neon or home PostgreSQL connection or write was made during this repository comparison. GitHub CI operates on disposable test databases, not staging records.

## Before deploying

1. Confirm the Render service is the protected staging service `fleet-master-rwanda-staging`; confirm actual current deployed SHA and recent successful release in its dashboard. Auto-deploy is documented as off; verify the setting.
2. In the correct Neon staging database, confirm database identity and migration history with a read-only query. Check filenames and checksums against the previously verified records; stop if anything is missing or unexpected. Do not paste credentials or personal records into chat.
3. Verify a usable backup/recovery point and the account's actual recovery entitlement. A Git commit is not a database backup. Do not run migrations, seed scripts, test suites, baseline resets or restore operations on the staging database for this code-only release.
4. Confirm the configured restricted application role and secrets remain unchanged. Do not copy local .env files into Render or expose secret values.

Read-only SQL (run only in the intended database):

```sql
BEGIN READ ONLY;
SELECT current_database() AS database_name;
SELECT filename, checksum FROM public.schema_migrations ORDER BY filename;
COMMIT;
```

Expected staging database name: `fleet_master_staging`. Expected migration filenames: `0001_baseline_schema.sql`, `0002_vehicle_assignment_history.sql`, `0003_maintenance_integrity.sql`, `0004_user_email_identity.sql`. Git blob equality is not proof of actual database migration history.

## Deploy exact candidate

- Render dashboard: https://dashboard.render.com/
- Open staging service, Manual Deploy, Deploy a specific commit, and select the full candidate SHA above.
- Retain the existing build command, start command, health check and environment; no pre-deploy migration command is needed.
- Build: `npm ci --prefix backend && npm ci --include=dev --prefix frontend && npm run build --prefix frontend`
- Start: `node backend/src/server.js`
- Readiness: https://fleet-master-rwanda-staging.onrender.com/ready — expect HTTP 200 and `{"status":"ready"}` after authorized access if required.
- Open https://fleet-master-rwanda-staging.onrender.com/ and sign in through the existing staging gate. Verify actual deployed commit and build logs, including split assets. Never share staging passwords or tokens.

## Browser acceptance record

All items start unchecked. Use synthetic employees, vehicles and drafts; avoid altering existing operational records. Record pass/fail with browser, viewport, exact deployed commit and sanitized observations. Stop on unexpected data changes or access-control failures.

- [ ] Staging access gate, login with approved test accounts; invalid credentials rejected; pending account cannot sign in.
- [ ] Registration creates pending account only; approval and role selection work for authorized administrator.
- [ ] Admin search, role filters, reject, deactivate and reactivate work for synthetic accounts.
- [ ] Fleet Manager cannot access admin APIs; admin cannot access fleet-only APIs; direct protected URL after sign-out redirects.
- [ ] Both dashboards have Log out, session revocation prevents replay, Back/refresh does not reopen an authorized workspace.
- [ ] Expired/revoked session redirects after authenticated 401; 403 and temporary network errors do not falsely log out.
- [ ] Vehicle registration, duplicate plate conflict, search, filters and fleet refresh.
- [ ] Driver assignment and unassignment; status and driver identity match backend records.
- [ ] Maintenance initiation releases assignment; completion does not restore availability until readiness confirmed.
- [ ] Fuel estimates for petrol/diesel/electric/hybrid; exclusion, save and review draft; no submission to Finance.
- [ ] Loading, empty, error and recovery states; no duplicated writes from rapid interaction.
- [ ] Narrow mobile (320 and 390 CSS px), tablet (768), desktop (1280+), zoom and keyboard navigation; no clipping or horizontal overflow.
- [ ] Dialog open/close, Escape, focus return, visible focus, form labels, screen-reader announcements and contrast; check actual computed CSS.
- [ ] Copyright footer and FMR branding on all routes; browser title; no credential logging.
- [ ] Readiness, deployed SHA, chunk retrieval and preserved database records.

## Rollback and outstanding gates

The last independently confirmed deployed code was `27c33be` on 2026-11-30; verify the actual known-good deployment in Render before using it. It predates secure logout and other hardening, so rollback is a temporary recovery choice, not a production-security endorsement. If necessary redeploy the verified previous code version, check readiness and affected workflows. Code rollback does not undo account or fleet writes; do not restore a database automatically.

Outstanding: real password reset and abuse prevention; organization/tenant isolation; atomic administrative transitions; exact server-side fuel cost arithmetic and fuel API tests; Driver and Finance Manager workspaces; proactive idle handling; browser interaction/accessibility tests; hosted recovery drill and privacy/security review. Existing unused repository assets are retained until a complete reference and provenance audit. Repository visibility and branch protection were not changed.

Release result: **pending actual deployment and browser acceptance**. Update this record with the verified deployed SHA, time, tests and unresolved defects after acceptance.
