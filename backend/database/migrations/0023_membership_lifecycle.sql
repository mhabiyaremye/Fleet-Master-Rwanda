-- Dormant additive candidate. Installation is separate, CI-only, and no ordinary
-- runtime grants are made here. Existing pending decisions remain immutable.
CREATE TABLE fmr_membership.lifecycle_events (
 organization_id bigint NOT NULL,
 target_membership_id bigint NOT NULL,
 actor_membership_id bigint NOT NULL,
 operation_id uuid NOT NULL,
 version bigint NOT NULL CHECK(version>0),
 action text NOT NULL,
 previous_status text NOT NULL,
 next_status text NOT NULL,
 role text NOT NULL CHECK(role IN ('Driver','Fleet Manager','Finance Manager')),
 revoked_sessions bigint NOT NULL CHECK(revoked_sessions>=0),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,target_membership_id,version),
 UNIQUE(organization_id,operation_id),
 FOREIGN KEY(organization_id,target_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK(actor_membership_id<>target_membership_id),
 CHECK((action='deactivate' AND previous_status='approved' AND next_status='deactivated')
    OR (action='reactivate' AND previous_status='deactivated' AND next_status='approved' AND revoked_sessions=0))
);
REVOKE ALL ON fmr_membership.lifecycle_events FROM PUBLIC;

CREATE FUNCTION fmr_membership.transition_lifecycle(p_sid uuid,p_user integer,p_org bigint,p_target bigint,p_action text,p_expected_version bigint,p_operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $lifecycle$
DECLARE
 a record;
 t record;
 v_version bigint;
 v_next text;
 v_count bigint;
 v_revoked bigint:=0;
 v_time timestamptz;
 v_previous_scope text;
 v_custody boolean;
BEGIN
 IF session_user<>'fleet_master_membership_executor' OR current_user<>'fleet_master_lifecycle_owner' THEN
  RAISE EXCEPTION 'Membership lifecycle capability unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Read committed required for lifecycle capability' USING ERRCODE='25000';
 END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_target IS NULL OR p_target<=0
 OR p_action IS NULL OR p_action NOT IN ('deactivate','reactivate') OR p_expected_version IS NULL OR p_expected_version<0 OR p_operation IS NULL THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_MEMBERSHIP_LIFECYCLE');
 END IF;
 SELECT m.membership_id,m.user_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL
 AND btrim(m.employee_id)<>'' AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED'); END IF;

 SELECT m.membership_id,m.user_id,m.status,m.role,m.employee_id,u.status AS account_status INTO t
 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE m.organization_id=p_org AND m.membership_id=p_target
 FOR UPDATE OF m FOR SHARE OF u;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_NOT_FOUND'); END IF;
 IF t.membership_id=a.membership_id OR t.user_id=a.user_id OR t.role='admin' THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED');
 END IF;
 IF t.role IS NULL OR t.role NOT IN ('Driver','Fleet Manager','Finance Manager') THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 -- Membership row lock serializes event versions and session issuance. The
 -- volatile function reads the latest committed events after obtaining the lock.
 SELECT COALESCE(max(version),0) INTO v_version FROM fmr_membership.lifecycle_events
 WHERE organization_id=p_org AND target_membership_id=p_target;
 IF v_version<>p_expected_version OR v_version=9223372036854775807
 OR EXISTS(SELECT 1 FROM fmr_membership.lifecycle_events WHERE organization_id=p_org AND operation_id=p_operation)
 OR (p_action='deactivate' AND t.status<>'approved')
 OR (p_action='reactivate' AND t.status<>'deactivated') THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 IF p_action='reactivate' AND (t.account_status IS DISTINCT FROM 'approved' OR t.employee_id IS NULL
 OR t.employee_id='' OR t.employee_id COLLATE "C" ~ '[[:cntrl:]]'
 OR t.employee_id<>btrim(t.employee_id,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
 OR (SELECT sum(CASE WHEN ascii(ch)>65535 THEN 2 ELSE 1 END) FROM regexp_split_to_table(t.employee_id,'') AS chars(ch))>128) THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 -- Conservative custody policy: never suspend a driver with unresolved
 -- custody or nonterminal journeys. Explicit tenant predicates plus existing
 -- operational RLS. Scope is transaction-local, installed only after
 -- live authorization. Restore it before any normal return or write.
 -- An exception aborts the calling statement/subtransaction, rolling back GUC changes.
 IF p_action='deactivate' THEN
  v_previous_scope:=current_setting('fmr.organization_id',true);
  PERFORM set_config('fmr.organization_id',p_org::text,true);
  IF current_setting('fmr.organization_id',true) IS DISTINCT FROM p_org::text THEN
   RAISE EXCEPTION 'Lifecycle tenant context mismatch';
  END IF;
  SELECT (
   EXISTS(SELECT 1 FROM public.vehicles WHERE organization_id=p_org AND assigned_membership_id=p_target)
   OR EXISTS(SELECT 1 FROM public.vehicle_assignment_history WHERE organization_id=p_org AND driver_membership_id=p_target AND unassigned_at IS NULL)
   OR EXISTS(SELECT 1 FROM public.trips WHERE organization_id=p_org AND driver_membership_id=p_target
     AND status NOT IN ('completed','cancelled','rejected'))) INTO v_custody;
  PERFORM set_config('fmr.organization_id',COALESCE(v_previous_scope,''),true);
  IF NULLIF(current_setting('fmr.organization_id',true),'') IS DISTINCT FROM NULLIF(v_previous_scope,'') THEN
   RAISE EXCEPTION 'Lifecycle tenant context restoration mismatch';
  END IF;
  IF v_custody THEN
   RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_CUSTODY_CONFLICT');
  END IF;
 END IF;
 v_next:=CASE WHEN p_action='deactivate' THEN 'deactivated' ELSE 'approved' END;
 -- Refuse reactivation of any pre-existing suspended membership with live
 -- old credentials. Never clear a revocation or silently repair legacy data.
 IF p_action='reactivate' AND EXISTS(SELECT 1 FROM public.user_sessions
  WHERE organization_id=p_org AND membership_id=p_target AND user_id=t.user_id AND revoked_at IS NULL) THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 UPDATE public.organization_memberships SET status=v_next,updated_at=clock_timestamp()
 WHERE organization_id=p_org AND membership_id=p_target AND status=t.status AND role=t.role;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Lifecycle transition mismatch'; END IF;
 IF p_action='deactivate' THEN
  UPDATE public.user_sessions SET revoked_at=clock_timestamp()
  WHERE organization_id=p_org AND membership_id=p_target AND user_id=t.user_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_revoked=ROW_COUNT;
 END IF;
 INSERT INTO fmr_membership.lifecycle_events(organization_id,target_membership_id,actor_membership_id,operation_id,version,action,previous_status,next_status,role,revoked_sessions)
 VALUES(p_org,p_target,a.membership_id,p_operation,v_version+1,p_action,t.status,v_next,t.role,v_revoked)
 RETURNING occurred_at INTO v_time;
 PERFORM 1 FROM public.user_sessions s
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.membership_id=a.membership_id
 AND s.credential_kind='legacy_jwt' AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Membership authority expired' USING ERRCODE='FM001'; END IF;

 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'targetMembershipId',p_target::text,'actorMembershipId',a.membership_id::text,
  'operationId',p_operation::text,'version',(v_version+1)::text,'action',p_action,'previousStatus',t.status,'nextStatus',v_next,
  'role',t.role,'revokedSessions',v_revoked::text,'occurredAt',to_char(v_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')); END; $lifecycle$;
REVOKE ALL ON FUNCTION fmr_membership.transition_lifecycle(uuid,integer,bigint,bigint,text,bigint,uuid) FROM PUBLIC;

-- Explicit read-only reconciliation, never replay a write. Null operation
-- requests current version; non-null returns only the authenticated actor's
-- exact tenant/target operation. A missing result is not a retry authorization.
CREATE FUNCTION fmr_membership.read_lifecycle(p_sid uuid,p_user integer,p_org bigint,p_target bigint,p_operation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $read_lifecycle$
DECLARE
 a record;
 t record;
 e record;
 v_version bigint;
BEGIN
 IF session_user<>'fleet_master_membership_executor' OR current_user<>'fleet_master_lifecycle_owner' THEN
  RAISE EXCEPTION 'Membership lifecycle capability unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Read committed required for lifecycle capability' USING ERRCODE='25000';
 END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_target IS NULL OR p_target<=0 THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_MEMBERSHIP_LIFECYCLE');
 END IF;
 SELECT m.membership_id,m.user_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL
 AND btrim(m.employee_id)<>'' AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED'); END IF;

 SELECT m.membership_id,m.user_id,m.status,m.role,m.employee_id,u.status AS account_status INTO t
 FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id
 WHERE m.organization_id=p_org AND m.membership_id=p_target
 FOR SHARE OF m FOR SHARE OF u;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_NOT_FOUND'); END IF;
 IF t.membership_id=a.membership_id OR t.user_id=a.user_id OR t.role='admin' THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_ACCESS_DENIED');
 END IF;
 IF t.role IS NULL OR t.role NOT IN ('Driver','Fleet Manager','Finance Manager') THEN
  RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_STATE_CONFLICT');
 END IF;
 IF p_operation IS NULL THEN
  SELECT COALESCE(max(version),0) INTO v_version FROM fmr_membership.lifecycle_events WHERE organization_id=p_org AND target_membership_id=p_target;
 PERFORM 1 FROM public.user_sessions s
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.membership_id=a.membership_id
 AND s.credential_kind='legacy_jwt' AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Membership authority expired' USING ERRCODE='FM001'; END IF;

  RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'targetMembershipId',p_target::text,'version',v_version::text,'status',t.status);
 END IF;
 SELECT * INTO e FROM fmr_membership.lifecycle_events
 WHERE organization_id=p_org AND target_membership_id=p_target AND operation_id=p_operation AND actor_membership_id=a.membership_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_NOT_FOUND'); END IF;
 PERFORM 1 FROM public.user_sessions s
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.membership_id=a.membership_id
 AND s.credential_kind='legacy_jwt' AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Membership authority expired' USING ERRCODE='FM001'; END IF;

 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'targetMembershipId',p_target::text,'actorMembershipId',a.membership_id::text,
  'operationId',e.operation_id::text,'version',e.version::text,'action',e.action,'previousStatus',e.previous_status,'nextStatus',e.next_status,
  'role',e.role,'revokedSessions',e.revoked_sessions::text,'occurredAt',to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')); END; $read_lifecycle$;
REVOKE ALL ON FUNCTION fmr_membership.read_lifecycle(uuid,integer,bigint,bigint,uuid) FROM PUBLIC;
