-- Disposable Phase 1 restricted invitation issue/queue and membership decision.
-- Prior production migrations and legacy/general runtime grants remain unchanged.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable C5 restricted consumers only'; END IF;
END $guard$;
CREATE ROLE fleet_master_c5_invitation_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_c5_enqueue_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_c5_membership_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_c5_invitation_ci LOGIN PASSWORD 'ci_only_fleet_master_c5_invitation_ci' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_c5_membership_ci LOGIN PASSWORD 'ci_only_fleet_master_c5_membership_ci' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_c5_invitation_ci,fleet_master_c5_membership_ci;
-- Even an isolated issuer login cannot commit a candidate invitation without
-- the outbox row. Legacy invitation rows are unaffected.
CREATE TABLE fmr_onboarding.c5_delivery_required(
 organization_id bigint NOT NULL,invitation_id uuid NOT NULL,
 PRIMARY KEY(organization_id,invitation_id),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES fmr_onboarding.invitation_delivery(organization_id,invitation_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE fmr_onboarding.c5_delivery_required OWNER TO fleet_master_ci;
REVOKE ALL ON fmr_onboarding.c5_delivery_required FROM PUBLIC;
GRANT INSERT(organization_id,invitation_id) ON fmr_onboarding.c5_delivery_required TO fleet_master_c5_invitation_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_c5_invitation_ci;
GRANT USAGE ON SCHEMA fmr_membership TO fleet_master_c5_membership_ci;
GRANT USAGE ON SCHEMA fmr_mfa TO fleet_master_c5_invitation_owner,fleet_master_c5_enqueue_owner,fleet_master_c5_membership_owner;
GRANT EXECUTE ON FUNCTION fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text) TO fleet_master_c5_invitation_owner,fleet_master_c5_enqueue_owner,fleet_master_c5_membership_owner;
GRANT USAGE ON SCHEMA public TO fleet_master_c5_invitation_owner,fleet_master_c5_membership_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_c5_invitation_owner,fleet_master_c5_enqueue_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_membership TO fleet_master_c5_membership_owner;
GRANT SELECT(organization_id,employee_id) ON public.organization_memberships TO fleet_master_c5_invitation_owner;
GRANT INSERT(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at) ON fmr_onboarding.invitations TO fleet_master_c5_invitation_owner;
GRANT SELECT(organization_id,actor_membership_id,invitation_id,revoked_at,accepted_at,expires_at,issued_tx) ON fmr_onboarding.invitations TO fleet_master_c5_enqueue_owner;
GRANT INSERT(organization_id,invitation_id,key_id,nonce,auth_tag,ciphertext,queued_at) ON fmr_onboarding.invitation_delivery TO fleet_master_c5_enqueue_owner;
GRANT SELECT(id,status),UPDATE(firstname) ON public.users TO fleet_master_c5_membership_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(status,role,updated_at) ON public.organization_memberships TO fleet_master_c5_membership_owner;
GRANT INSERT(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role),SELECT(decided_at) ON fmr_membership.decisions TO fleet_master_c5_membership_owner;

CREATE FUNCTION fmr_onboarding.c5_issue(p_sid uuid,p_version uuid,p_session_digest bytea,p_user integer,p_org bigint,p_member bigint,p_invite uuid,p_email text,p_employee text,p_role text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $issue$
DECLARE v_at timestamptz; v_count integer;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_c5_invitation_ci' OR current_user<>'fleet_master_c5_invitation_owner' THEN
  RAISE EXCEPTION 'Invitation capability unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_invite IS NULL
 OR p_email IS NULL OR octet_length(p_email)>254 OR p_email<>lower(p_email) OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_email COLLATE "C" ~ '[[:cntrl:]]' OR p_employee IS NULL OR octet_length(p_employee) NOT BETWEEN 1 AND 128
 OR p_employee<>btrim(p_employee) OR p_employee COLLATE "C" ~ '[[:cntrl:]]'
 OR p_role IS NULL OR p_role NOT IN ('Driver','Fleet Manager','Finance Manager') OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_INVITATION_INPUT');
 END IF;
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RETURN jsonb_build_object('ok',false,'code','ONBOARDING_ACCESS_DENIED'); END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id=p_org AND employee_id=p_employee) THEN
  RETURN jsonb_build_object('ok',false,'code','INVITATION_CONFLICT');
 END IF;
 v_at:=clock_timestamp();
 INSERT INTO fmr_onboarding.invitations(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at)
 VALUES(p_org,p_invite,p_member,p_email,p_employee,p_role,p_digest,v_at,v_at+interval '24 hours') ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_CONFLICT'); END IF;
 INSERT INTO fmr_onboarding.c5_delivery_required(organization_id,invitation_id) VALUES(p_org,p_invite);
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RAISE EXCEPTION 'Invitation authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'invitationId',p_invite::text,
 'actorMembershipId',p_member::text,'expiresAt',to_char((v_at+interval '24 hours') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $issue$;
CREATE FUNCTION fmr_onboarding.c5_enqueue(p_sid uuid,p_version uuid,p_session_digest bytea,p_user integer,p_org bigint,p_member bigint,p_invite uuid,p_key text,p_nonce text,p_tag text,p_ciphertext text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $enqueue$
DECLARE n integer;
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_c5_invitation_ci' OR current_user<>'fleet_master_c5_enqueue_owner' THEN
  RAISE EXCEPTION 'Invitation delivery unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_invite IS NULL
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{1,64}$' OR p_nonce IS NULL OR p_nonce !~ '^[0-9a-f]{24}$'
 OR p_tag IS NULL OR p_tag !~ '^[0-9a-f]{32}$' OR p_ciphertext IS NULL OR length(p_ciphertext) NOT BETWEEN 2 AND 2048
 OR p_ciphertext !~ '^([0-9a-f]{2})+$' THEN RETURN false; END IF;
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RETURN false; END IF;
 -- Only the issuing transaction can enqueue this exact actor's invitation.
 IF NOT EXISTS(SELECT 1 FROM fmr_onboarding.invitations i WHERE i.organization_id=p_org
 AND i.invitation_id=p_invite AND i.actor_membership_id=p_member AND i.revoked_at IS NULL
 AND i.accepted_at IS NULL AND i.expires_at>clock_timestamp() AND i.issued_tx=pg_current_xact_id()) THEN RETURN false; END IF;
 INSERT INTO fmr_onboarding.invitation_delivery(organization_id,invitation_id,key_id,nonce,auth_tag,ciphertext,queued_at)
 VALUES(p_org,p_invite,p_key,p_nonce,p_tag,p_ciphertext,clock_timestamp()) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN false; END IF;
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RAISE EXCEPTION 'Delivery authority expired' USING ERRCODE='FM001'; END IF;
 RETURN true;
END $enqueue$;
CREATE FUNCTION fmr_membership.c5_decide(p_sid uuid,p_version uuid,p_session_digest bytea,p_user integer,p_org bigint,p_member bigint,p_target bigint,p_action text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $decision$
DECLARE
 t record;
 v_next_status text;
 v_next_role text;
 v_timestamp timestamptz;
 v_count integer;
BEGIN
 -- The isolated capability must hold exact current opaque privileged assurance.
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'fleet_master_c5_membership_ci' OR current_user<>'fleet_master_c5_membership_owner' THEN
  RAISE EXCEPTION 'Membership capability unavailable' USING ERRCODE='42501';
 END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_target IS NULL OR p_target<=0
 OR p_action IS NULL OR p_action NOT IN ('approve','reject')
 OR (p_action='approve' AND (p_role IS NULL OR p_role NOT IN ('Driver','Fleet Manager','Finance Manager')))
 OR (p_action='reject' AND p_role IS NOT NULL) THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_MEMBERSHIP_DECISION');
 END IF;
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED'); END IF;

 SELECT m.membership_id,m.user_id,m.status,m.role,m.employee_id,u.status AS account_status INTO t
 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE m.organization_id=p_org AND m.membership_id=p_target
 FOR UPDATE OF m FOR SHARE OF u;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_NOT_FOUND'); END IF;
 IF t.membership_id=p_member OR t.user_id=p_user OR t.role='admin' THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED');
 END IF;
 IF t.status<>'pending' THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT'); END IF;
 -- Mirror PRODUCT-03A JavaScript trim and UTF-16 length rules on UTF-8 PostgreSQL.
 IF p_action='approve' AND (t.account_status IS DISTINCT FROM 'approved' OR t.employee_id IS NULL
 OR t.employee_id='' OR t.employee_id COLLATE "C" ~ '[[:cntrl:]]'
 OR t.employee_id<>btrim(t.employee_id,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
 OR (SELECT sum(CASE WHEN ascii(ch)>65535 THEN 2 ELSE 1 END) FROM regexp_split_to_table(t.employee_id,'') AS chars(ch))>128) THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 v_next_status:=CASE WHEN p_action='approve' THEN 'approved' ELSE 'rejected' END;
 v_next_role:=CASE WHEN p_action='approve' THEN p_role ELSE t.role END;
 UPDATE public.organization_memberships SET status=v_next_status,role=v_next_role,updated_at=clock_timestamp()
 WHERE organization_id=p_org AND membership_id=p_target AND status='pending' AND role IS NOT DISTINCT FROM t.role;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Membership transition mismatch'; END IF;
 INSERT INTO fmr_membership.decisions(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role)
 VALUES(p_org,p_target,p_member,p_action,'pending',v_next_status,t.role,v_next_role)
 RETURNING decided_at INTO v_timestamp;
 -- Authority rows remain locked. Recheck database-clock expiry after any wait.
 IF NOT fmr_mfa.lock_c5_session_assurance(p_sid,p_version,p_session_digest,p_user,p_org,p_member,'admin') THEN RAISE EXCEPTION 'Membership authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'proposal',jsonb_build_object(
 'organizationId',p_org::text,'actorMembershipId',p_member::text,'targetMembershipId',p_target::text,
 'action',p_action,'expectedStatus','pending','nextStatus',v_next_status,'previousRole',t.role,'nextRole',v_next_role),
 'decidedAt',to_char(v_timestamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')); END; $decision$;

REVOKE ALL ON FUNCTION fmr_onboarding.c5_issue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text),fmr_onboarding.c5_enqueue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text),fmr_membership.c5_decide(uuid,uuid,bytea,integer,bigint,bigint,bigint,text,text) FROM PUBLIC;
ALTER FUNCTION fmr_onboarding.c5_issue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text) OWNER TO fleet_master_c5_invitation_owner;
ALTER FUNCTION fmr_onboarding.c5_enqueue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text) OWNER TO fleet_master_c5_enqueue_owner;
ALTER FUNCTION fmr_membership.c5_decide(uuid,uuid,bytea,integer,bigint,bigint,bigint,text,text) OWNER TO fleet_master_c5_membership_owner;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_c5_invitation_owner,fleet_master_c5_enqueue_owner;
REVOKE CREATE ON SCHEMA fmr_membership FROM fleet_master_c5_membership_owner;
GRANT EXECUTE ON FUNCTION fmr_onboarding.c5_issue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text),fmr_onboarding.c5_enqueue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text) TO fleet_master_c5_invitation_ci;
GRANT EXECUTE ON FUNCTION fmr_membership.c5_decide(uuid,uuid,bytea,integer,bigint,bigint,bigint,text,text) TO fleet_master_c5_membership_ci;
DO $audit$
DECLARE r record; f record; n record;
BEGIN
 FOR r IN SELECT oid,rolname,rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles
 WHERE rolname IN ('fleet_master_c5_invitation_owner','fleet_master_c5_enqueue_owner','fleet_master_c5_membership_owner','fleet_master_c5_invitation_ci','fleet_master_c5_membership_ci') LOOP
  IF r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
  OR r.rolcanlogin IS DISTINCT FROM (r.rolname IN ('fleet_master_c5_invitation_ci','fleet_master_c5_membership_ci'))
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
  OR has_database_privilege(r.oid,current_database(),'CREATE') THEN RAISE EXCEPTION 'Unsafe restricted consumer role'; END IF;
  FOR n IN SELECT oid FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema' LOOP
   IF has_schema_privilege(r.oid,n.oid,'CREATE') THEN RAISE EXCEPTION 'Unexpected schema CREATE'; END IF;
  END LOOP;
  IF r.rolcanlogin AND EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace
    WHERE s.nspname NOT LIKE 'pg_%' AND s.nspname<>'information_schema' AND
    CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
    WHEN c.relkind IN ('r','p','v','m','f') THEN has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    ELSE false END) THEN RAISE EXCEPTION 'Direct executor data privilege'; END IF;
 END LOOP;
 FOR f IN SELECT p.oid,p.proowner,p.prosecdef,p.proconfig,p.proname FROM pg_proc p WHERE p.oid IN('fmr_onboarding.c5_issue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text)'::regprocedure,'fmr_onboarding.c5_enqueue(uuid,uuid,bytea,integer,bigint,bigint,uuid,text,text,text,text)'::regprocedure,'fmr_membership.c5_decide(uuid,uuid,bytea,integer,bigint,bigint,bigint,text,text)'::regprocedure) LOOP
  IF NOT f.prosecdef OR NOT COALESCE(f.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'],false)
  OR NOT has_function_privilege(CASE WHEN f.proname='c5_decide' THEN 'fleet_master_c5_membership_ci' ELSE 'fleet_master_c5_invitation_ci' END,f.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM pg_roles p WHERE NOT p.rolsuper AND p.oid<>f.proowner
     AND p.rolname<>CASE WHEN f.proname='c5_decide' THEN 'fleet_master_c5_membership_ci' ELSE 'fleet_master_c5_invitation_ci' END
     AND has_function_privilege(p.oid,f.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Unexpected restricted function boundary'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname IN ('fleet_master_c5_invitation_ci','fleet_master_c5_membership_ci') AND (has_function_privilege(p.oid,'fmr_mfa.lock_c5_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure,'EXECUTE') OR has_function_privilege(p.oid,'fmr_mfa.check_session_assurance(uuid,uuid,bytea,integer,bigint,bigint,text)'::regprocedure,'EXECUTE')))
 THEN RAISE EXCEPTION 'Direct assurance lock privilege'; END IF;
END $audit$;
COMMIT;
SELECT 'ADM06D2C5_RESTRICTED_ONBOARDING_CAPABILITIES_VERIFIED';
