# Employee onboarding credential and temporary persistence witness

The credential primitive generates an opaque 256-bit random secret, derives a SHA-256 digest and prepares an invitation record with a fixed 24-hour expiry. Only the digest belongs in storage. This is an internal preparation result, not an issued invitation. The plaintext must never be logged or persisted; delivery requires confirmed persistence and a separately qualified channel.

The existing guarded tenant API integration suite exercises a PostgreSQL temporary table on one CI connection: duplicate employee ID in an organization, same ID in another organization, digest-only storage, exact expiry boundary, wrong organization, replay and revocation. The table is rolled back and its absence asserted. No application migration, grant, permanent persistence, runtime executor, HTTP route, delivery or account creation is added. The fixture's synthetic actor is not proof of live authority. The single-connection witness does not establish cross-transaction concurrency safety or durable commit reconciliation.

Next: restricted transaction-bound executor, permanent additive schema qualified only in disposable CI, live authority rechecks, recipient ownership verification, concurrent redemption, audit and uncertain commit handling. Production remains B5 NO-GO.
