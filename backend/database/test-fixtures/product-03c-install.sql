-- CI-only installation. No grant to general runtime or operational roles.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable CI installation only'; END IF;
END $guard$;
GRANT USAGE ON SCHEMA public TO fleet_master_membership_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_membership TO fleet_master_membership_owner;
GRANT SELECT(id,status),UPDATE(firstname) ON public.users TO fleet_master_membership_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_membership_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(status,role,updated_at) ON public.organization_memberships TO fleet_master_membership_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_membership_owner;
GRANT INSERT(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role),SELECT(decided_at) ON fmr_membership.decisions TO fleet_master_membership_owner;
ALTER FUNCTION fmr_membership.decide(uuid,integer,bigint,bigint,text,text) OWNER TO fleet_master_membership_owner;
ALTER FUNCTION fmr_membership.decide(uuid,integer,bigint,bigint,text,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_membership FROM fleet_master_membership_owner;
GRANT USAGE ON SCHEMA fmr_membership TO fleet_master_membership_executor;
GRANT EXECUTE ON FUNCTION fmr_membership.decide(uuid,integer,bigint,bigint,text,text) TO fleet_master_membership_executor;
COMMIT;
