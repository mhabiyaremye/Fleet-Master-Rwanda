-- Explicit installation only, after migrations and tenant-operations.sql.
-- Administrator must provision fleet_master_runtime LOGIN NOINHERIT
-- NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION and grant
-- fleet_master_operations with INHERIT FALSE, SET TRUE, ADMIN FALSE.
-- Never install these grants against a legacy live database without a cutover.
BEGIN;
GRANT USAGE ON SCHEMA public TO fleet_master_runtime;
GRANT SELECT (id,email,password,status,role,firstname,lastname) ON public.users TO fleet_master_runtime;
GRANT SELECT (membership_id,organization_id,user_id,role,status,employee_id) ON public.organization_memberships TO fleet_master_runtime;
GRANT SELECT (organization_id,status) ON public.organizations TO fleet_master_runtime;
GRANT SELECT ON public.user_sessions TO fleet_master_runtime;
GRANT INSERT (id,user_id,organization_id,membership_id,expires_at,device_info) ON public.user_sessions TO fleet_master_runtime;
-- Opaque session issuance only: no update privilege on digest, kind, version or absolute expiry.
GRANT INSERT (credential_kind,token_digest,session_version,created_at,last_activity_at) ON public.user_sessions TO fleet_master_runtime;
GRANT UPDATE (last_activity_at,revoked_at,revocation_reason) ON public.user_sessions TO fleet_master_runtime;
-- FOR SHARE needs UPDATE on at least one column. Transitional column grants
-- intentionally exclude credentials, membership role/status and organization status.
GRANT UPDATE (firstname) ON public.users TO fleet_master_runtime;
GRANT UPDATE (employee_id) ON public.organization_memberships TO fleet_master_runtime;
GRANT UPDATE (display_name) ON public.organizations TO fleet_master_runtime;
COMMIT;
