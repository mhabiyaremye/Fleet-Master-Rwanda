# Hosted Administrator acceptance (synthetic only)

An explicit production-mode exception is restricted to the dedicated acceptance database and read-only operational role. Existing CI fixture flags, legacy routes, onboarding, membership mutations and other tenant business endpoints remain disabled. Login is Administrator-only, with real persisted sessions; staging access is separately password protected. Production and the existing staging service and database are untouched.

Frontend build must set VITE_TENANT_ONLY_MODE=true. Runtime requires FMR_HOSTED_ACCEPTANCE=true, TENANT_ONLY_MODE=true, NODE_ENV=production, SERVE_FRONTEND=true, STAGING_ACCESS_ENABLED=true, verified database TLS, the exact acceptance host/database and independent fleet_master_runtime role. Use independently generated secrets via hosting configuration, not source control. No hosted test fixture installation or privileged database URL.

Acceptance scope: login, logout, protected navigation, full organization counts, employee search, filters, pagination and detail read; peer organization's data must remain inaccessible. Disabled mutations are not accepted as implemented. B5 remains NO-GO for production, real data, hosted CI fixtures and expenditure.
