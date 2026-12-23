-- C5.3 disposable candidate only; never install as a production migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR to_regprocedure('fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)') IS NULL
 THEN RAISE EXCEPTION 'Disposable C5 enforcement only'; END IF;
END $guard$;
CREATE ROLE fleet_master_c5_runtime_ci LOGIN PASSWORD 'ci_only_c5_runtime_password'
 NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_c5_runtime_ci;
GRANT fleet_master_operations,fleet_master_operations_read TO fleet_master_c5_runtime_ci
 WITH INHERIT FALSE,SET TRUE,ADMIN FALSE;
-- Same public column capabilities as the existing restricted runtime, but
-- no change to that role. Only this synthetic login gets the locked predicate.
GRANT USAGE ON SCHEMA public TO fleet_master_c5_runtime_ci;
GRANT SELECT (id,email,password,status,role,firstname,lastname) ON public.users TO fleet_master_c5_runtime_ci;
GRANT SELECT (membership_id,organization_id,user_id,role,status,employee_id) ON public.organization_memberships TO fleet_master_c5_runtime_ci;
GRANT SELECT (organization_id,status) ON public.organizations TO fleet_master_c5_runtime_ci;
GRANT SELECT ON public.user_sessions TO fleet_master_c5_runtime_ci;
GRANT INSERT (id,user_id,organization_id,membership_id,expires_at,device_info) ON public.user_sessions TO fleet_master_c5_runtime_ci;
GRANT INSERT (credential_kind,token_digest,session_version,created_at,last_activity_at) ON public.user_sessions TO fleet_master_c5_runtime_ci;
GRANT UPDATE (last_activity_at,revoked_at,revocation_reason) ON public.user_sessions TO fleet_master_c5_runtime_ci;
GRANT UPDATE (firstname) ON public.users TO fleet_master_c5_runtime_ci;
GRANT UPDATE (employee_id) ON public.organization_memberships TO fleet_master_c5_runtime_ci;
GRANT UPDATE (display_name) ON public.organizations TO fleet_master_c5_runtime_ci;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_c5_runtime_ci;
GRANT EXECUTE ON FUNCTION fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)
 TO fleet_master_c5_runtime_ci;

-- Retire old JWT rows in this disposable database before fencing new issuance.
-- No application role can use a previously issued JWT as a privileged proof.
UPDATE public.user_sessions SET revoked_at=clock_timestamp(), revocation_reason='user_logout'
 WHERE credential_kind='legacy_jwt' AND revoked_at IS NULL;
CREATE FUNCTION fmr_mfa.guard_c5_candidate_issuance()
 RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE permitted boolean;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR TG_TABLE_SCHEMA<>'public'
 OR TG_TABLE_NAME<>'user_sessions' THEN RAISE EXCEPTION 'Disposable C5 issuance only'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.credential_kind='legacy_jwt' AND (NEW.credential_kind<>'legacy_jwt' OR NEW.revoked_at IS NULL)
  THEN RAISE EXCEPTION 'Legacy credential disabled' USING ERRCODE='P4095'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.credential_kind IS DISTINCT FROM 'opaque_v1' OR NEW.organization_id IS NULL OR NEW.membership_id IS NULL
 THEN RAISE EXCEPTION 'Tenant opaque credentials required' USING ERRCODE='P4095'; END IF;
 -- Sole privileged issuance exception: the existing exact C4 finalizer login
 -- executing as its non-login definer, which atomically persists assurance.
 IF session_user='fleet_master_preauth_final_ci' AND current_user='fleet_master_preauth_final_owner'
 THEN RETURN NEW; END IF;
 -- Ordinary issuance may create only a currently approved Driver session.
 -- Lock in the same authority order as the application issue path.
 PERFORM id FROM public.users WHERE id=NEW.user_id AND status='approved' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='P4095'; END IF;
 SELECT true INTO permitted FROM public.organization_memberships m
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE m.membership_id=NEW.membership_id AND m.organization_id=NEW.organization_id
 AND m.user_id=NEW.user_id AND m.role='Driver' AND m.status='approved'
 AND length(btrim(m.employee_id))>0 AND o.status='active' FOR SHARE OF m,o;
 IF permitted IS DISTINCT FROM true THEN RAISE EXCEPTION 'Password-only privileged issuance denied' USING ERRCODE='P4095'; END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION fmr_mfa.guard_c5_candidate_issuance() FROM PUBLIC;
CREATE TRIGGER c5_candidate_issuance_guard BEFORE INSERT OR UPDATE ON public.user_sessions
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.guard_c5_candidate_issuance();

DO $audit$
DECLARE r oid; f oid; rel record;
BEGIN
 SELECT oid INTO STRICT r FROM pg_roles WHERE rolname='fleet_master_c5_runtime_ci';
 f:='fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND
 (NOT rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>2
 OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.roleid WHERE m.member=r
 AND (p.rolname NOT IN ('fleet_master_operations','fleet_master_operations_read') OR m.inherit_option OR NOT m.set_option OR m.admin_option))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=r)
 OR has_database_privilege(r,current_database(),'CREATE')
 OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND has_schema_privilege(r,oid,'CREATE'))
 OR NOT has_function_privilege(r,f,'EXECUTE')
 OR has_function_privilege('fleet_master_runtime',f,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='fmr_mfa'
 AND p.oid<>f AND has_function_privilege(r,p.oid,'EXECUTE'))
 THEN RAISE EXCEPTION 'Unexpected candidate privilege'; END IF;
 FOR rel IN SELECT c.oid,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='fmr_mfa' LOOP
  IF rel.relkind='S' THEN
   IF has_sequence_privilege(r,rel.oid,'USAGE,SELECT,UPDATE') THEN RAISE EXCEPTION 'MFA sequence access'; END IF;
  ELSIF rel.relkind IN ('r','p','v','m','f') THEN
   IF has_table_privilege(r,rel.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(r,rel.oid,'SELECT,INSERT,UPDATE,REFERENCES')
   THEN RAISE EXCEPTION 'MFA direct data access'; END IF;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.user_sessions WHERE credential_kind='legacy_jwt' AND revoked_at IS NULL)
 THEN RAISE EXCEPTION 'Legacy session still active'; END IF;
END $audit$;
COMMIT;
\echo ADM06D2C5_CANDIDATE_RUNTIME_AND_ISSUANCE_FENCE_VERIFIED
