-- Disposable CI only; dedicated nonlogin definer and login executor.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_audit_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_audit_reader LOGIN PASSWORD 'ci_only_audit_reader' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA public TO fleet_master_audit_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_membership TO fleet_master_audit_owner;
GRANT SELECT(id,status) ON public.users TO fleet_master_audit_owner;
GRANT SELECT(organization_id,status) ON public.organizations TO fleet_master_audit_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id) ON public.organization_memberships TO fleet_master_audit_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at) ON public.user_sessions TO fleet_master_audit_owner;
GRANT SELECT(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role,decided_at) ON fmr_membership.decisions TO fleet_master_audit_owner;
GRANT SELECT(organization_id,target_membership_id,actor_membership_id,version,action,previous_status,next_status,role,revoked_sessions,occurred_at) ON fmr_membership.lifecycle_events TO fleet_master_audit_owner;
ALTER FUNCTION fmr_membership.read_audit_history(uuid,integer,bigint,bigint,bigint,integer) OWNER TO fleet_master_audit_owner;
ALTER FUNCTION fmr_membership.read_audit_history(uuid,integer,bigint,bigint,bigint,integer) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_membership FROM fleet_master_audit_owner;
GRANT USAGE ON SCHEMA fmr_membership TO fleet_master_audit_reader;
GRANT EXECUTE ON FUNCTION fmr_membership.read_audit_history(uuid,integer,bigint,bigint,bigint,integer) TO fleet_master_audit_reader;
COMMIT;
