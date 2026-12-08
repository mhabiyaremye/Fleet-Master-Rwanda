-- Explicit isolated test/profile-probe role only. Not a production grant script.
-- Administrator must provision fleet_master_legacy_profile LOGIN NOINHERIT
-- NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION; no memberships.
BEGIN;
GRANT USAGE ON SCHEMA public TO fleet_master_legacy_profile;
GRANT SELECT (id,firstname,lastname,role,status) ON public.users TO fleet_master_legacy_profile;
-- Row locking requires UPDATE on at least one column; no password or role updates.
GRANT UPDATE (firstname) ON public.users TO fleet_master_legacy_profile;
GRANT SELECT (id,user_id,organization_id,membership_id,credential_kind,token_digest,session_version,created_at,last_activity_at,expires_at,revoked_at)
 ON public.user_sessions TO fleet_master_legacy_profile;
GRANT UPDATE (last_activity_at) ON public.user_sessions TO fleet_master_legacy_profile;
COMMIT;
