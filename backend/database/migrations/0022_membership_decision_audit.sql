-- Additive, dormant capability. No application login receives EXECUTE here.
-- Installation/ownership transfer must be separately authorized.
CREATE SCHEMA fmr_membership;
REVOKE ALL ON SCHEMA fmr_membership FROM PUBLIC;
CREATE TABLE fmr_membership.decisions (
 organization_id bigint NOT NULL,
 target_membership_id bigint NOT NULL,
 actor_membership_id bigint NOT NULL,
 action text NOT NULL,
 previous_status text NOT NULL CHECK(previous_status='pending'),
 next_status text NOT NULL,
 previous_role text,
 next_role text,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,target_membership_id),
 FOREIGN KEY(organization_id,target_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK(actor_membership_id<>target_membership_id),
 CHECK(previous_role IS NULL OR previous_role IN ('Driver','Fleet Manager','Finance Manager')),
 CHECK((action='approve' AND next_status='approved' AND next_role IS NOT NULL AND next_role IN ('Driver','Fleet Manager','Finance Manager'))
 OR (action='reject' AND next_status='rejected' AND next_role IS NOT DISTINCT FROM previous_role))
);
REVOKE ALL ON fmr_membership.decisions FROM PUBLIC;

CREATE FUNCTION fmr_membership.decide(p_sid uuid,p_user integer,p_org bigint,p_target bigint,p_action text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $decision$
DECLARE
 a record;
 t record;
 v_next_status text;
 v_next_role text;
 v_timestamp timestamptz;
 v_count integer;
BEGIN
 -- The executor is a trusted isolated service, not an end-user database login.
 -- JWT verification is the service's responsibility; live DB authority is checked here.
 IF session_user<>'fleet_master_membership_executor' OR current_user<>'fleet_master_membership_owner' THEN
  RAISE EXCEPTION 'Membership capability unavailable' USING ERRCODE='42501';
 END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_target IS NULL OR p_target<=0
 OR p_action IS NULL OR p_action NOT IN ('approve','reject')
 OR (p_action='approve' AND (p_role IS NULL OR p_role NOT IN ('Driver','Fleet Manager','Finance Manager')))
 OR (p_action='reject' AND p_role IS NOT NULL) THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_MEMBERSHIP_DECISION');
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
 VALUES(p_org,p_target,a.membership_id,p_action,'pending',v_next_status,t.role,v_next_role)
 RETURNING decided_at INTO v_timestamp;
 -- Authority rows remain locked. Recheck database-clock expiry after any wait.
 PERFORM 1 FROM public.user_sessions s
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.membership_id=a.membership_id
 AND s.credential_kind='legacy_jwt' AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Membership authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'proposal',jsonb_build_object(
 'organizationId',p_org::text,'actorMembershipId',a.membership_id::text,'targetMembershipId',p_target::text,
 'action',p_action,'expectedStatus','pending','nextStatus',v_next_status,'previousRole',t.role,'nextRole',v_next_role),
 'decidedAt',to_char(v_timestamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')); END; $decision$;
REVOKE ALL ON FUNCTION fmr_membership.decide(uuid,integer,bigint,bigint,text,text) FROM PUBLIC;
