-- Install only on the isolated assignment CI database, after PRODUCT-03C.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_lifecycle_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public TO fleet_master_lifecycle_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_membership TO fleet_master_lifecycle_owner;
-- UPDATE on an innocuous column is needed for existing FOR SHARE row locks.
GRANT SELECT(id,status),UPDATE(firstname) ON public.users TO fleet_master_lifecycle_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_lifecycle_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(status,updated_at) ON public.organization_memberships TO fleet_master_lifecycle_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(revoked_at) ON public.user_sessions TO fleet_master_lifecycle_owner;
GRANT SELECT(organization_id,assigned_membership_id) ON public.vehicles TO fleet_master_lifecycle_owner;
GRANT SELECT(organization_id,driver_membership_id,unassigned_at) ON public.vehicle_assignment_history TO fleet_master_lifecycle_owner;
GRANT SELECT(organization_id,driver_membership_id,status) ON public.trips TO fleet_master_lifecycle_owner;
GRANT SELECT,INSERT ON fmr_membership.lifecycle_events TO fleet_master_lifecycle_owner;
ALTER FUNCTION fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid) OWNER TO fleet_master_lifecycle_owner;
ALTER FUNCTION fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid) SECURITY DEFINER;
ALTER FUNCTION fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid) OWNER TO fleet_master_lifecycle_owner;
ALTER FUNCTION fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_membership FROM fleet_master_lifecycle_owner;
GRANT EXECUTE ON FUNCTION fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid),fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid) TO fleet_master_membership_executor;
COMMIT;
