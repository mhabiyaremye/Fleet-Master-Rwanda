-- Disposable CI only. Not a migration; no existing runtime grants changed.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_auth_admission LOGIN PASSWORD 'ci_only_auth_admission' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE SCHEMA fmr_auth_admission;
REVOKE ALL ON SCHEMA fmr_auth_admission FROM PUBLIC;
CREATE TABLE fmr_auth_admission.guard (
 singleton boolean PRIMARY KEY CHECK(singleton),
 key_fingerprint text CHECK(key_fingerprint ~ '^[0-9a-f]{64}$')
);
INSERT INTO fmr_auth_admission.guard(singleton) VALUES(true);
CREATE TABLE fmr_auth_admission.buckets (
 kind text NOT NULL CHECK(kind IN ('account','ip')),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 1000),
 expires_at timestamptz NOT NULL,
 blocked_until timestamptz NOT NULL CHECK(blocked_until<=expires_at),
 PRIMARY KEY(kind,digest)
);
CREATE INDEX ON fmr_auth_admission.buckets(expires_at);
CREATE TABLE fmr_auth_admission.leases (
 lease_id uuid PRIMARY KEY,
 acquired_at timestamptz NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA fmr_auth_admission FROM PUBLIC;
GRANT USAGE ON SCHEMA fmr_auth_admission TO fleet_master_auth_admission;
GRANT SELECT ON fmr_auth_admission.guard TO fleet_master_auth_admission;
GRANT UPDATE(key_fingerprint) ON fmr_auth_admission.guard TO fleet_master_auth_admission;
GRANT SELECT,INSERT,UPDATE,DELETE ON fmr_auth_admission.buckets TO fleet_master_auth_admission;
GRANT SELECT,INSERT,DELETE ON fmr_auth_admission.leases TO fleet_master_auth_admission;
COMMIT;
