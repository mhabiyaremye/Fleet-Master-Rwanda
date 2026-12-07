# A4.1a — Opaque credential primitive
2026-12-07. AUTH-01 and AUTH-03 foundation only. Baseline 4fb90078800946fc42a5b770aae4f3b1a6d1b053.
- Uses Node built-in crypto.randomBytes(32), canonical unpadded base64url (43 characters), no user input or new dependency.
- Strict decoder round-trip rejects aliases, padding, invalid types and lengths. SHA-256 of canonical ASCII token returns 32-byte Buffer for future BYTEA storage. Never log raw credentials or digest.
- Unit tests: exact representation, 4096-sample distinctness smoke test, malformed/noncanonical rejection, digest determinism, digest replay mismatch. Sampling is not proof of collision impossibility; unique DB digest constraint and fail-closed collision handling remain A4.2.
- Unit suite registered in backend/package.json; existing CI validates all tests. No route import, session issuance, cookie, schema, live configuration or dependency change. AUTH-01 remains open until actual login issuance/uniqueness tested; AUTH-03 remains open until DB and log evidence.
- Full checkout consumer inventory still required before A4.1 completion/route integration; connector index review in A3 was partial. Next isolated work: cookie primitives and origin/CSRF validation, then database repository.
