# Administrator onboarding — invitation policy candidate

This increment defines an inert invitation proposal, not an active employee-creation endpoint. Existing legacy registration is not tenant onboarding.

An approved administrator in an active organization may propose an invitation for a canonical employee ID, normalized email and operational role. Organization and actor identity must be obtained from the authenticated server context. No client-supplied tenant selector, account status, privileged role, password or token. Membership stays pending; no automatic grant.

Before activating any onboarding route: establish a restricted executor and additive schema in disposable CI, atomically enforce organization/employee ID uniqueness and existing identity ownership, prevent account enumeration, generate opaque expiring one-time invitation credentials with digest-only storage, implement verified recipient acceptance and replay/concurrency rejection, audit issuance/revocation/acceptance, reconcile uncertain writes, and verify browser/HTTP/database isolation. Do not reuse legacy global registration or grant general runtime INSERT privileges. Invitation delivery and identity ownership verification remain unresolved. No hosted deployment, live activation, migrations or spending authorized by this increment; B5 NO-GO remains.

The policy and test cases are registered through the existing account-contracts unit suite.
