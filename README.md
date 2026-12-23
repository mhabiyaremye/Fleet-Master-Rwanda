# Fleet Master Rwanda (FMR)

Fleet Master Rwanda is a fleet operations management platform being developed for organizations operating vehicles in Rwanda. It aims to improve vehicle availability, driver accountability, maintenance planning, fuel budgeting and visibility into fleet operations through one secure, accessible system.

The intended customers include hotels, NGOs, logistics companies and other organizations managing fleets. These target segments and their operational needs remain subject to customer discovery. Real-time GPS and IoT integration are planned; they are not prerequisites for the core fleet management workflows.

> **Project status:** Development and protected staging. The application is not yet approved for production customer data. The initial customer pilot is targeted for January 2027, subject to security, tenant isolation, reliability and privacy release gates.

## Current engineering checkpoint — 15 December 2026

The current verified master is `b5bf022a8ef3ea6cb64cd0c0eddbcd280c8f61ce` (backend [CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/49484519966), frontend [CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/49484520021)). The reconciled baseline is 879 regression tests (619 backend and 260 frontend), 53 mandatory negative controls and 36 tenant responsive checks. PR [#122](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/pull/122) is a separately verified, unmerged dependency-adoption candidate; do not treat it as master or a deployed release.

Read the [repository governance and release readiness checkpoint](docs/REPOSITORY_GOVERNANCE.md) for current progress, priority gates, branch lifecycle and engineering SOPs. Older dated snapshots below and in historical records must not be interpreted as current release evidence. Production, hosted activation and B5 remain NO-GO.

## Ownership

© 2026 Habiyaremye Mustakim. All rights reserved. Fleet Master Rwanda is intended as proprietary software. See [COPYRIGHT.md](COPYRIGHT.md) and [LICENSE](LICENSE) for the declared ownership, rights reservation, third-party license exceptions and developer review policy.

## Contents

- [Current capabilities](#current-capabilities)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Developer setup](#developer-setup)
- [Environment configuration](#environment-configuration)
- [Database management](#database-management)
- [Administrator initialization](#administrator-initialization)
- [Testing and CI](#testing-and-ci)
- [Staging deployment](#staging-deployment)
- [Security and reliability](#security-and-reliability)
- [Engineering workflow](#engineering-workflow)
- [Roadmap and documentation](#roadmap-and-documentation)

## Engineering handbook

Start with the [Engineering & product handbook](docs/ENGINEERING_HANDBOOK.md) for system architecture, business boundaries, secure implementation rules, CI, future-feature design and release gates. Review the handbook with its referenced authoritative ADRs and acceptance records; proposed process rules require owner approval.

## Current capabilities

**Authoritative delivery plan:** [Engineering master plan](docs/ENGINEERING_MASTER_PLAN.md) and [active acceptance checklist](docs/WORKFLOW_ACCEPTANCE_CHECKLIST.md). These supersede older roadmap status statements. Hosted release identity remains unverified; tenant functionality is gated and not approved for customer data.

| Area | Current state |
| --- | --- |
| Authentication | Legacy JWT compatibility; opaque cookie sessions, CSRF, shared login admission, recovery and MFA foundations have passed isolated CI. Live MFA activation and hosted acceptance remain blocked. |
| Account administration | Registration, membership approval/rejection, deactivation/reactivation, employee directory/details, administrator overview and audit/history workflows verified in disposable CI; hosted acceptance pending. |
| Vehicles | Vehicle registration, availability and driver assignment management. |
| Assignment history | Transactional assignment and unassignment with database integrity constraints. |
| Maintenance | Initiation, updates, completion and return-to-service workflows with transactional integrity. |
| Fuel planning | Fuel budget proposal functionality; further workflow review and testing remain necessary. |
| Deployment | Protected Render staging, Neon PostgreSQL, readiness endpoint and separate backend/frontend CI. |
| Multi-tenancy | Integrated in tenant-only mode, with 22 RLS-protected operational tables, independent runtime login and tested tenant workflows; production activation and hosted acceptance remain blocked. |
| Trips and expenses | Tenant trip and reimbursement browser workflow verified in CI; advance settlement UI and hosted acceptance pending. |
| Document management and communications | Tenant HTTP integration verified; full browser acceptance, real document scanner and storage safeguards pending. |

## Architecture

FMR uses React and Vite for the browser interface, Express on Node.js for HTTP endpoints, and PostgreSQL for persistent data. Backend business modules separate routes and service logic where implemented. The application and HTTP server entry points are separated.

```mermaid
flowchart TD
    U[Browser] --> F[React frontend]
    F --> A[Express API]
    A --> S[Authentication and business modules]
    S --> P[(PostgreSQL)]
    G[GitHub repository] --> C[GitHub Actions CI]
    C --> R[Manual staging release]
    R --> A
```

In local development, Vite serves the frontend separately and proxies configured API paths to the backend at `http://localhost:3000`. On Render staging, Express serves the built React frontend and API from the same origin. The hosting application role and privileged migration role are separate.

| Technology | Use |
| --- | --- |
| Node.js 24.x and npm | Runtime and dependency management |
| React 19 and React Router | User interface and client navigation |
| Vite 8 | Frontend development and production builds |
| Express 5 | HTTP application |
| PostgreSQL 16+ | Relational data and integrity constraints |
| bcryptjs and jsonwebtoken | Password verification and JWT handling |
| node:test, React server rendering and ESLint | Backend regression tests, frontend rendering tests and static analysis |
| GitHub Actions | Independent automated validation |
| Render and Neon | Current hosted staging infrastructure |

## Repository structure

```text
Fleet-Master-Rwanda/
├── .github/workflows/           # Backend and frontend CI
├── .env.example                # Backend configuration template
├── backend/
│   ├── bootstrap.js            # Interactive administrator initialization
│   ├── database/
│   │   ├── migrations/         # Authoritative numbered SQL migrations
│   │   └── README.md           # Database-specific documentation
│   ├── scripts/                # Migration and test utilities
│   ├── src/
│   │   ├── app.js              # Express application
│   │   ├── server.js           # HTTP startup
│   │   ├── config/             # Environment, database and HTTP configuration
│   │   ├── middleware/         # Authentication and authorization
│   │   └── modules/            # Business functionality
│   └── tests/                  # Unit, integration and API regression tests
├── frontend/
│   ├── .env.example            # Public frontend configuration template
│   ├── src/
│   │   ├── assets/
│   │   ├── features/           # Authentication, administration and fleet UI
│   │   ├── routes/             # Client-side route protection
│   │   ├── services/           # API client
│   │   ├── shared/             # Shared design tokens and UI components
│   │   ├── App.jsx
│   │   └── index.css
│   ├── tests/                  # Frontend rendering regression tests
│   └── README.md
├── docs/                       # Roadmap, architecture decisions and reviews
└── README.md
```

This tree highlights the active application, not every repository file. The superseded root-level static HTML, CSS, JavaScript and landing photographs were removed from the active tree on December 1, 2026. Their history remains in Git. React/Vite under `frontend/` is the sole supported browser application; Express serves its compiled output. Historical SQL files outside `backend/database/migrations/` are retained for provenance, not execution. Shared frontend components, layouts and styles live under `frontend/src/shared/`. See [repository cleanup record](docs/REPOSITORY_CLEANUP_2026-12-01.md).

## Developer setup

### Prerequisites

- Git and a supported Node.js 24.x installation with npm.
- A local PostgreSQL server, version 16 or newer. CI uses PostgreSQL 16.
- A terminal and code editor (for example, VS Code or GitHub Codespaces).
- Authorized access to the repository.

Clone and install the locked dependencies from the repository root:

```bash
git clone https://github.com/mhabiyaremye/Fleet-Master-Rwanda.git
cd Fleet-Master-Rwanda
npm ci --prefix backend
npm ci --include=dev --prefix frontend
```

Create a private root `.env` from `.env.example` and fill in the required local values. On a fresh clone only, when `.env` does not already exist:

```bash
cp .env.example .env
chmod 600 .env
```

On Windows, copy the template using your editor or `Copy-Item` in PowerShell; restrict access to the resulting file using Windows permissions. Never overwrite an existing working `.env`.

Generate a random JWT signing secret locally, for example using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Store the result privately in `.env`, not in Git or shared logs.

**Database onboarding limitation:** the current migration runner does not allow a dedicated everyday `fleet_master_dev` database. It supports explicitly named test databases and staging. A guarded, independently initialized development database target is pending. Do not bypass the allowlist, run the baseline against an existing database, use staging for everyday development, or use integration-test databases to store valuable data. The [Testing and CI](#testing-and-ci) section describes the current reproducible test setup. Developers with an already initialized compatible local database can use it after verifying its migration history and taking a backup.

After verifying that your local database is initialized and `.env` points to it, start the application in two separate terminals from the repository root:

```bash
npm run dev --prefix backend
```

```bash
npm run dev --prefix frontend
```

Open the Vite address printed in the terminal (normally `http://localhost:5173`). In Codespaces, keep forwarded development ports private. The local frontend proxy targets port 3000, so changing the backend port requires updating the proxy configuration as well. If the local service is unreachable, check the server binding, port and PostgreSQL connectivity before changing security settings.

## Environment configuration

Backend configuration is loaded from the repository-root `.env` when present, or supplied by the hosting environment. Do not commit real credentials.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Environment mode. Production uses stricter CORS defaults. |
| `HOST`, `PORT` | HTTP listening address and port; the local template uses `127.0.0.1:3000`. |
| `db_host`, `db_port`, `db_name`, `db_user`, `db_password` | Local PostgreSQL connection values; legacy names are still required by migration and test scripts. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Uppercase equivalents supported by runtime database configuration. Do not configure conflicting values in both naming schemes. |
| `DATABASE_URL` | Alternative runtime database connection string. Takes precedence over individual database fields. |
| `DB_SSL_MODE` | `disable` for trusted local development; `verify-full` for hosted databases. |
| `DB_SSL_CA` | Optional custom certificate authority for verified TLS. |
| `JWT_SECRET` | Private random signing secret. |
| `CORS_ALLOWED_ORIGINS` | Comma-separated exact allowed origins, without trailing slashes. |
| `STAGING_ACCESS_ENABLED`, `STAGING_ACCESS_PASSWORD`, `STAGING_ACCESS_SECRET` | Hosted staging access protection settings. |

The runtime rejects `sslmode`, `sslcert`, `sslkey`, `sslrootcert` and `ssl` query parameters in `DATABASE_URL`. Configure TLS through `DB_SSL_MODE` instead. Hosted configuration must explicitly enable verified TLS; the current runtime defaults to disabled TLS when no mode is supplied.

Keep the staging migration variables (`MIGRATION_TARGET`, `STAGING_DB_HOST`, `STAGING_DB_NAME`, `STAGING_DB_USER`, `STAGING_DB_PASSWORD`, `STAGING_DB_PORT`, `STAGING_DB_SSL_MODE`, optional `STAGING_DB_SSL_CA`) separate from application configuration. Supply migration credentials only for the approved maintenance operation, then clear them.

The frontend uses `frontend/.env.example`. Leave `VITE_API_BASE_URL` empty for the existing local proxy or same-origin staging deployment. Only set it when the frontend deliberately uses a separate API origin. **Never store secrets in `VITE_` variables**: they may be included in browser-delivered JavaScript.

## Database management

The authoritative migration directory is `backend/database/migrations/`. Historical staging evidence recorded these migrations (not the complete current repository migration inventory; current hosted schema identity remains unverified):

| Migration | Purpose |
| --- | --- |
| `0001_baseline_schema.sql` | Initial application schema |
| `0002_vehicle_assignment_history.sql` | Transactional assignment history and constraints |
| `0003_maintenance_integrity.sql` | Maintenance integrity constraints |
| `0004_user_email_identity.sql` | Unique normalized email identity |

The migration runner records filenames and SHA-256 checksums in `public.schema_migrations`. It validates migration history, uses a transaction and a shared advisory lock, checks the target database name and PostgreSQL version, and rolls back on execution errors. The lock coordinates migration runners that use the same lock; it does not prevent all normal application writes or eliminate schema lock impact.

Approved local targets currently include `fleet_master_restore_test`, `fleet_master_migration_test`, `fleet_master_baseline_test`, `fleet_master_runner_test`, `fleet_master_assignment_test` and `fleet_master_admin_test`. The baseline test target intentionally applies only migration 0001; the runner test target uses fixture migrations. Use test targets only for their intended purpose. The runner currently enforces a local-host restriction for four integration-test targets, not all non-staging targets; use local hosts for all test and development work.

For an already provisioned disposable test database, for example:

```bash
node backend/scripts/migrate.cjs apply fleet_master_assignment_test
```

Never edit a migration already applied to a database. Add a new numbered migration and tests. Never blindly initialize an existing schema or apply historical SQL files outside the authoritative runner. Before any hosted migration, review compatibility, lock impact, checksums, recovery and the exact database/role. Staging requires explicit `MIGRATION_TARGET=staging`, separate migration credentials and verified TLS; do not run it as part of normal developer setup.

### Data environments and backups

The home laptop's local PostgreSQL, Codespaces test databases and Neon staging database contain independent records. Git synchronizes source code and migration files, not database contents. Keep production customer data separate from development and staging data.

Create private, access-controlled and encrypted database backups, and verify restoration into a separate disposable database. Do not commit dumps, passwords or customer records. Do not overwrite one environment with another without an approved migration or recovery plan. Neon staging has a configured six-hour history window; a complete restoration drill and independent backup process remain outstanding.

See [database documentation](backend/database/README.md) for additional context. That document is being reconciled with the current runner and deployment capabilities; older limitations there may no longer apply.

## Administrator initialization

After initializing and verifying an authorized application database, run the interactive bootstrap command from the repository root:

```bash
npm run admin:bootstrap --prefix backend
```

The script displays the connected database name, role, address and port. Verify these values against your intended local environment before confirming. Type the database name, provide the requested administrator details, enter and confirm the hidden password, then type `CREATE` only if the target is correct. The script stops if an administrator already exists. Do not use this tool to reset an existing administrator password or create accounts in integration databases that are about to be reset.

## Testing and CI

### Local verification

```bash
npm run test:unit --prefix backend
npm run lint --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
```

For the complete backend suite, provision isolated PostgreSQL test databases first. Integration suites may reset or modify test data. Never point them at staging, production or a database containing valuable records.

### Reproducible test database setup

The backend CI provisions a fresh PostgreSQL 16 instance and a non-superuser role owning four disposable databases. To reproduce this locally, use a fresh isolated local PostgreSQL instance, connect to its `postgres` database as an authorized database administrator, and run the following **only if these role/database names are not already in use**:

```sql
CREATE ROLE fleet_master_ci LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
```

In `psql`, set a private password with `\password fleet_master_ci`, then create the test databases:

```sql
CREATE DATABASE fleet_master_baseline_test OWNER fleet_master_ci;
CREATE DATABASE fleet_master_runner_test OWNER fleet_master_ci;
CREATE DATABASE fleet_master_assignment_test OWNER fleet_master_ci;
CREATE DATABASE fleet_master_admin_test OWNER fleet_master_ci;
```

Configure a private test `.env` with `db_host=127.0.0.1`, the local PostgreSQL port, `db_user=fleet_master_ci`, the test role password, `db_name=fleet_master_assignment_test` and a test-only `JWT_SECRET`. Do not reuse hosted credentials. If a working development `.env` exists, preserve it and use a separate disposable checkout or environment for this procedure.

Initialize the four schemas and run the suite from the repository root:

```bash
node backend/scripts/migrate.cjs apply fleet_master_baseline_test
node backend/scripts/migrate.cjs apply fleet_master_runner_test
node backend/scripts/migrate.cjs apply fleet_master_assignment_test
node backend/scripts/migrate.cjs apply fleet_master_admin_test
npm run test:all --prefix backend
```

The workflow file is the executable reference for CI provisioning. This local reproduction is based on the CI configuration; a fresh developer onboarding run still needs to be verified independently.

### GitHub Actions

- [Backend CI](.github/workflows/backend-ci.yml): locked dependencies, isolated PostgreSQL provisioning, versioned schemas, unit/integration/API tests.
- [Frontend CI](.github/workflows/frontend-ci.yml): locked dependencies, ESLint, Node-based React rendering regression tests and production build.

Both workflows run on pushes and pull requests to `master`. The backend workflow also supports manual dispatch. Frontend rendering tests do not exercise browser events, computed CSS, accessibility announcements or end-to-end workflows. Automated frontend browser tests are not yet configured.

### Verified release evidence

At commit `27c33be` on 30 November 2026, local and independent CI backend regression suites passed all 172 tests (73 unit, 3 migrations, 7 assignment, 38 maintenance, 11 administration, 6 email identity, 14 maintenance API and 20 authentication API), with zero failures, cancellations or skips. [Backend CI run](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46393816156) and [frontend CI run](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46393816078) succeeded. This is a dated baseline, not a guarantee about future commits.

Dependency audit commands:

```bash
npm audit --prefix backend
npm audit --prefix frontend
```

The last verified staging build reported zero dependency audit vulnerabilities. Dependency audits are not a substitute for application security testing.

## Staging deployment

The current protected staging service is hosted on Render and uses Neon PostgreSQL. It is not the customer production environment. The last verified deployed commit is `27c33be` (30 November 2026). Production infrastructure remains to be established.

| Setting | Value |
| --- | --- |
| Branch | `master` |
| Build command | `npm ci --prefix backend && npm ci --include=dev --prefix frontend && npm run build --prefix frontend` |
| Start command | `node backend/src/server.js` |
| Health check | `/ready` |
| Auto-Deploy | Off — controlled manual release |
| Pre-Deploy Command | Not configured; migrations are separately controlled |

Release procedure:

1. Review the intended commit, schema compatibility and test results.
2. Verify database recovery arrangements; apply any authorized pending migrations separately using the migration role.
3. Verify independent backend and frontend CI for the exact commit.
4. Manually deploy the verified commit in Render.
5. Confirm the deployed commit, build logs and readiness response.
6. Verify staging login, logout, role authorization and affected fleet workflows using test accounts and synthetic data.
7. Record the result and retain a known-good rollback candidate.

A passing `/ready` check confirms database connectivity, not every business function. Code rollback does not reverse database migrations; assess compatibility before rolling back. Graceful shutdown, deployment continuity and restoration drills remain pending. Do not restore a database as a routine response to an application bug.

## Security and reliability

Current safeguards include database-backed session validation, normalized email uniqueness, generic login errors, restricted staging migration access, verified hosted database TLS, HTTP security headers and transactional fleet operations. The repository excludes environment files and common backup artifacts.

Important outstanding work includes login abuse protection, secure password recovery and registration review, complete logout and browser-cache behaviour, organization-scoped authorization, cross-tenant regression tests, graceful shutdown, monitoring, backup and restore testing, frontend accessibility and performance. Do not describe these items as implemented until verified.

Use least-privilege database and application roles. Never log or share passwords, tokens, reset links, connection strings or customer records. If credentials are exposed, rotate them promptly and verify that dependent services use the new configuration. Report suspected vulnerabilities privately to the project maintainer rather than posting secrets or exploit details in public issues.

Before processing real customer personal data, assess applicable Rwandan data protection requirements, including registration, data minimization, retention, security obligations and authorization for overseas hosting or transfers where required. The staging infrastructure and free hosting plans are development resources, not a production availability guarantee.

## Engineering workflow

`master` is currently the shared development branch across the home laptop and GitHub browser-based development. Codespaces may also be used when available. Coordinate changes, fetch remote updates and preserve unrelated local work. Review the current implementation before introducing new files or dependencies.

- Define business invariants and acceptance criteria before implementation.
- Prefer small, focused changes, meaningful names and reusable components.
- Add regression coverage for behavioural changes; run relevant tests before committing when a safe development environment is available. For browser-only changes, review the complete diff, use a non-forced update against the verified parent commit, and require passing independent CI before another implementation or a staging release.
- Review `git diff`, stage explicit file paths and run `git diff --cached --check`.
- Never commit `.env`, secrets, database backups or customer data. `.gitignore` does not remove previously tracked files or historical secrets.
- Use descriptive commits, verify CI, and deploy deliberately.
- Update architecture decisions and documentation when behaviour or procedures change.

## December 1 frontend staging candidate

See [the 2026-12-01 staging release record](docs/STAGING_RELEASE_2026-12-01.md) for the independently CI-verified candidate, database compatibility evidence, controlled deployment, acceptance checklist and rollback procedure. This record does not confirm a new deployment.

## Roadmap and documentation

Current priorities are repository and UI standardization, deployment reliability and preservation of local data, while critical account security and tenant isolation remain production release gates. The next major business modules and GPS/IoT work follow the secure core platform. Customer rollout is conditional on validated operational workflows, security, privacy, recovery and reliability.

- [Development roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Architecture decision register](docs/ARCHITECTURE_DECISIONS.md)
- [Engineering review](docs/ENGINEERING_REVIEW.md)
- [Database infrastructure](backend/database/README.md)
- [Frontend documentation](frontend/README.md)
- [Shared UI guide](docs/FRONTEND_UI_GUIDE.md)

These supporting documents are being updated alongside the implementation. Where older instructions conflict with current source code and CI, inspect and reconcile them before executing commands. Formal contribution and security policies are planned. Review historical licensing, third-party notices and external contribution permissions with the owner before distribution.
