# ADR — Incremental stack evolution for Fleet Master Rwanda
Date: 2026-12-09. Status: proposed adoption sequence; owner supplied technology categories; specific library selections below are engineering recommendations pending compatibility verification. Baseline master 61cf2d5; PR55 still in review. Complements ENGINEERING_HANDBOOK.md, ADMIN_PRODUCTION_READINESS.md, AUTHENTICATION_SECURITY_ACCEPTANCE_MATRIX.md. No packages installed, migration applied, infrastructure provisioned or production access authorized by this ADR.

## Context
Frontend React/Vite/React Router, JavaScript ESM. Backend Express/Node, CommonJS, node-postgres, bcrypt and legacy JWT. Existing versioned SQL migrations, explicit transaction clients, restricted PostgreSQL roles and RLS, isolated CI databases, browser regression suites, Render staging and Neon PostgreSQL. Keep modular monolith and existing working capabilities. Add tools only with measured benefit; no simultaneous rewrite or duplicate database abstraction. Pin reviewed compatible dependencies through package lockfiles and existing CI.

## Decisions and gates
| Layer | Recommendation | Acceptance |
|---|---|---|
| Language | TypeScript both ends, strict new code; allowJs during migration | Incremental JS/TS coexistence, preserve module format and entrypoints, tsc --noEmit separate from build, typecheck CI; verify existing test/build/start and staging compatibility |
| API contracts | Zod | Strict schemas on body/path/query and selected responses, bounded sizes, exact role enums, no silent coercion, password bytes and normalization preserved, typed safe errors, test malformed/unknown fields and existing contracts; types are not runtime authorization |
| SQL | Drizzle preferred, node-postgres retained | Prove Drizzle bound to already-acquired transaction client; no additional pool, no nested transaction or session role escape, parameterization, explicit tenant predicates, same role/context/locks, read/write restrictions, two-org and pooled reuse tests. Keep raw SQL for locks, RLS, migrations and critical services; retain current SQL migration runner/checksums, never auto-push to hosted DB. Prisma or Knex alternatives only if pilot fails; no multiple ORMs |
| Server data | TanStack Query | Tenant + identity/session generation + resource + filters/cursor keys, cancel and clear on logout/org/authority change, no persisted sensitive cache, no protected fetch on locked session, avoid retry 401/403/409 or mutations, bounded retry transient safe reads, validate results, test stale responses and cross-tenant cache leakage; invalidate after confirmed writes |
| Routing and UI state | Keep React Router and server-authorized routes; local React state | Route guards only UX; server verifies current role/org on every request. Zustand only for concrete cross-component client-only state; never store bearer/cookie/session secrets or duplicate query cache |
| Maps | Leaflet preferred after operational trip/location contracts | Evaluate tile/geocoding/routing service separately; OSM public tiles not a production-scale entitlement, comply with provider usage/attribution, restricted keys, cost and privacy review. No live GPS collection without purpose, permission, retention and tenant authorization |
| Packaging | Docker and local compose | Multi-stage reproducible build, non-root runtime, pinned base versions/digests, no secrets in layers, minimal dependencies, health/readiness and graceful shutdown, synthetic dev DB separate from hosted; preserve existing Render path until tested |
| Delivery | Extend GitHub Actions | Existing CI retained, add typecheck, lockfile audit, image/SBOM and dependency scanning, least-privileged permissions, pinned third-party actions, protected environments/manual deployment gate, exact artifact/commit promotion, migrations separately approved, rollback and post-deploy checks |
| Logs | Pino structured JSON, request correlation | Allowlisted metadata, sanitized IDs, redact credentials/PII/headers/URLs/reset links, no body dumps, bounded log volume and retention; separate durable audit events; test redaction |
| Errors/telemetry | Sentry (conditional privacy approval), metrics and tracing | Separate environments, release tags, scrub client/server event payloads before transmission, no default PII, no session replay by default, limited sampling, restricted access and retention; verify no secrets or cross-org records exported |
| Recovery | Daily encrypted backups and verified point-in-time recovery where available | Check actual Neon plan/history window, retention and permissions; approved RPO/RTO, separate protected recovery artifacts, scheduled restore drill into isolated DB, integrity and RLS checks, alerts for failures; no assumption backups currently exist |
| Abuse and jobs | Shared atomic rate limiter and PostgreSQL transactional outbox first | Bounded per-account/trusted-IP admission and notification worker; implement with existing PostgreSQL or evaluate Redis only if measured contention or throughput warrants, no per-instance-only limiter, no job secrets, retry and idempotency tests |
| Capacity | Load testing (k6 candidate), metrics, resource budgets | Define realistic traffic model; test p95/p99, errors, CPU/memory, DB pool and query plans, outbox lag, recovery and sustained load; no unsupported million-user claims |

## Rollout
0. Resolve overview PR55 and verify exact master CI and screenshots; no blanket package upgrades.
1. TS-01 toolchain only: inspect lockfiles/node version/build, add pinned TypeScript and necessary type declarations, strict config for new files, typecheck scripts and CI, preserve ESM frontend and CommonJS backend, no application migration in bootstrap PR. Verify full regression and rollback.
2. TS-02/ZOD-01: first Admin API contract as vertical slice, retain old compatible error/status shape, build typed domain models and validation tests; migrate next touched modules gradually.
3. ADM-02 shared layout/typography and ADM-03 directory reliability: use bounded safe reads, test Drizzle first in a read-only tenant-scoped pilot, require parity and isolation before adoption. TanStack Query cache pilot on Admin only after API contracts and scoped read behavior. Do not combine ORM and query-cache rollouts in one PR.
4. ADM-04–08: lifecycle, history, auth, outbox, tenant administration; use typed contracts, keep critical SQL and RLS checks. Preserve existing mandatory security acceptance matrix.
5. OPS: structured logs, privacy-reviewed error monitoring, Docker, backups/restore, release gating; begin operational prerequisites early in independent PRs but no production activation without security evidence. Maps during Fleet/Trips phase, not Admin.
6. Complete remaining dashboards and cross-role workflows, load/soak/fault tests, restore drills, independent security review and owner-approved production gate.

## References reviewed
- TypeScript allowJs: https://www.typescriptlang.org/tsconfig/allowJs.html
- Zod: https://zod.dev/
- Drizzle node-postgres and RLS: https://orm.drizzle.team/docs/get-started/postgresql-existing and https://orm.drizzle.team/docs/rls
- node-postgres same-client transactions: https://node-postgres.com/features/transactions
- TanStack Query keys and retries: https://tanstack.com/query/latest/docs/framework/react/guides/query-keys and https://tanstack.com/query/latest/docs/framework/react/guides/query-retries
- Leaflet and public tile policy: https://leafletjs.com/examples-v1/quick-start/ and https://operations.osmfoundation.org/policies/tiles/
- Sentry scrubbing: https://www.sentry.help/en/articles/13964268-what-are-sentry-s-data-scrubbing-options
- Prisma alternative advanced PostgreSQL: https://www.prisma.io/docs/orm/contract-authoring/advanced-postgresql
- Knex transactions: https://knexjs.org/guide/transactions

## Expanded target stack — owner proposal 2026-12-09
This addendum extends the decisions above; it does not authorize a framework rewrite, installation, provisioning, hosted changes or GPS collection. Predecessor f02b8b7 passed frontend #242 and backend #264; visual review and merge still outstanding. This documentation-only revision needs its own CI evidence.

| Layer | Recommended choice and gate |
|---|---|
| Forms | React Hook Form + Zod resolver. Pilot an Admin form after shared validation; retain server-side validation, accessible errors, explicit destructive confirmation, single-flight submissions and uncertain-outcome reconciliation. |
| UI | Tailwind + shadcn/ui, preferred to MUI for local component ownership and design control. Existing shared tokens and primitives are authoritative until migrated. Test CSS cascade/preflight, bundle size, focus, dialog semantics, keyboard, contrast, long labels, scrolling and all role layouts. No global reset or wholesale replacement in first PR. |
| Backend | Keep structured Express with TypeScript: routes/controllers, validation, policy, services/use cases, transaction-bound repositories, typed errors and injected dependencies. NestJS remains a separately evaluated alternative; guards and DI do not automatically provide tenant isolation. Do not duplicate or bypass transaction/RLS boundaries. |
| API | REST + OpenAPI generated from shared Zod contracts where practical; verify generator support, generated client and CI drift checks, versioned error and pagination contracts, document security and role policies. No public sensitive Swagger UI. tRPC not selected for external device/mobile interoperability needs. |
| Cache and jobs | Redis + BullMQ as target when capacity/operational requirements justify provision. PostgreSQL remains authoritative for records, lifecycle transactions, audit and transactional outbox. Relay after commit; idempotent workers, bounded retry/backoff, dead-letter handling, crash-after-send reconciliation, deduplication and monitoring. Redis cache keys scope org and authority, TTLs and invalidation; separate workloads/eviction and memory budgets, TLS/auth/private access. Rate limiting atomic/shared, before expensive work, bounded and fail-safe on outage. Never rely on Redis for authorization or durable business state. |
| Realtime | Socket.IO with Redis adapter for multi-instance live GPS, later. Authorize handshake and every subscription/action against current session and membership; server-derived rooms, revocation disconnect, cross-org negative tests, reconnect snapshot/cursor, bounded payload/rate/backpressure. Pub/sub is not durable history. Verify load-balancer affinity for HTTP long polling, or explicitly test WebSocket-only policy and reconnects. |
| GPS storage | PostGIS for spatial queries; native PostgreSQL time partitioning/indexes baseline. Evaluate TimescaleDB only against actual extension support, RLS compatibility, partition/retention semantics, volume and query plans. No extension installed or provider compatibility assumed. Separate telemetry from transactional tables, tenant-scoped device identities, deduplicated points, bounded ingestion, retention and access policy; no unauthorized collection. |
| Testing | Preserve existing node:test and Python Chromium checks, including real PostgreSQL integration and RLS tests. Vitest for new TS/frontend units, Supertest for targeted HTTP contracts, Playwright for cross-browser flows (Chromium/Firefox/WebKit), keyboard, long registers, scrolling and actual screenshots. Add alongside current evidence; migrate only with parity, no skipped critical tests. Real Safari device acceptance remains distinct from WebKit emulation. |
| Ops | Docker, controlled GitHub Actions CI/CD, Pino, privacy-reviewed Sentry, recovery drills and k6 load testing as already defined. No production claim without measured SLOs, RPO/RTO and independently verified tenant isolation. |

### Sequence reconciliation
Finish overview ADM-01. TS-01 foundation, ZOD-01 shared validation and API contract pilot; ADM-02 shared shell/typography and scoped Tailwind/shadcn pilot; ADM-03 bounded read API, separate Drizzle and TanStack Query pilots; form pilot with React Hook Form. Continue ADM-04–09, authentication security gates and account history/notifications; use durable outbox before introducing BullMQ. Operational prerequisites may be done as independent work items before release. Test tools introduced incrementally without losing coverage. Only when Fleet/Trips requirements, location privacy and capacity model are approved introduce PostGIS, GPS ingestion, Leaflet, Redis adapter and realtime; evaluate TimescaleDB later. Keep the modular monolith and one dashboard at a time. No dependency versions selected until implementation compatibility review.

### Additional official references
- React Hook Form Zod: https://react-hook-form.com/integrations/zod
- shadcn existing Vite projects: https://ui.shadcn.com/docs/installation/vite
- Nest guards: https://docs.nestjs.com/guards
- OpenAPI: https://spec.openapis.org/oas/
- BullMQ idempotency: https://docs.bullmq.io/patterns/idempotent-jobs
- Socket.IO adapter: https://socket.io/docs/v4/redis-adapter/
- Playwright browsers: https://playwright.dev/docs/browsers

## Proposed database isolation evolution — 2026-12-09
Owner requested a cloud database per customer organization. See [CLOUD_DATABASE_PER_TENANT_ADR.md](CLOUD_DATABASE_PER_TENANT_ADR.md) for dedicated Neon project target, control-plane separation, routing/authority gates, connection pooling and isolated proof-of-concept sequence. This is a proposed change, not an activated migration. Existing shared RLS safeguards and regression tests remain; new typed query and cache pilots depend on verified routing and authority boundaries.
