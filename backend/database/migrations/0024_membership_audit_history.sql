-- Dormant candidate. No new table, no runtime grants, no history changes.
-- Install separately only in disposable CI. A trusted caller must verify JWT.
-- Page order is causal: decision at cursor 0, then lifecycle versions 1..INT8_MAX.
-- Initial cursor -1; no fabricated decision for pre-existing memberships.
CREATE FUNCTION fmr_membership.read_audit_history(p_sid uuid,p_user integer,p_org bigint,p_target bigint,p_after bigint,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $audit_history$
DECLARE
 v_actor bigint;
 v_current_actor bigint;
 v_result jsonb;
BEGIN
 IF session_user<>'fleet_master_audit_reader' OR current_user<>'fleet_master_audit_owner' THEN
  RAISE EXCEPTION 'Membership audit capability unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'on' THEN
  RAISE EXCEPTION 'Read-only read committed transaction required' USING ERRCODE='25000';
 END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_target IS NULL OR p_target<=0
 OR p_after IS NULL OR p_after< -1 OR p_limit IS NULL OR p_limit<1 OR p_limit>100 THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_AUDIT_QUERY');
 END IF;
 -- No row locks: the definer has SELECT only. Read committed authorization
 -- before and after retrieval, with fresh snapshots and wall-clock expiry.
 SELECT m.membership_id INTO v_actor
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND btrim(m.employee_id)<>''
 AND u.status='approved' AND o.status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','AUDIT_ACCESS_DENIED'); END IF;
 -- Target existence and page share a single snapshot; every audit branch is scoped.
 WITH target AS (
  SELECT membership_id FROM public.organization_memberships WHERE organization_id=p_org AND membership_id=p_target
 ), candidates AS (
  SELECT 0::bigint AS cursor, 'decision'::text AS source,d.actor_membership_id,d.action,d.previous_status,d.next_status,
   d.previous_role,d.next_role,NULL::bigint AS revoked_sessions,d.decided_at AS occurred_at
  FROM fmr_membership.decisions d JOIN target t ON t.membership_id=d.target_membership_id
  WHERE d.organization_id=p_org AND p_after<0
  UNION ALL
  SELECT e.version,'lifecycle',e.actor_membership_id,e.action,e.previous_status,e.next_status,
   e.role,e.role,e.revoked_sessions,e.occurred_at
  FROM fmr_membership.lifecycle_events e JOIN target t ON t.membership_id=e.target_membership_id
  WHERE e.organization_id=p_org AND e.version>p_after
 ), bounded AS (
  SELECT * FROM candidates ORDER BY cursor LIMIT p_limit+1
 ), page AS (
  SELECT * FROM bounded ORDER BY cursor LIMIT p_limit
 )
 SELECT CASE WHEN EXISTS(SELECT 1 FROM target) THEN jsonb_build_object(
  'ok',true,'organizationId',p_org::text,'targetMembershipId',p_target::text,
  'events',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'cursor',cursor::text,'source',source,'actorMembershipId',actor_membership_id::text,
   'action',action,'previousStatus',previous_status,'nextStatus',next_status,
   'previousRole',previous_role,'nextRole',next_role,'revokedSessions',revoked_sessions::text,
   'occurredAt',to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) ORDER BY cursor) FROM page),'[]'::jsonb),
  'nextCursor',CASE WHEN (SELECT count(*) FROM bounded)>p_limit THEN (SELECT max(cursor)::text FROM page) ELSE NULL END)
 ELSE jsonb_build_object('ok',false,'code','AUDIT_NOT_FOUND') END INTO v_result;
 SELECT m.membership_id INTO v_current_actor
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND btrim(m.employee_id)<>''
 AND u.status='approved' AND o.status='active';
 IF v_current_actor IS DISTINCT FROM v_actor THEN
  RETURN jsonb_build_object('ok',false,'code','AUDIT_ACCESS_DENIED');
 END IF;
 RETURN v_result; END; $audit_history$;
REVOKE ALL ON FUNCTION fmr_membership.read_audit_history(uuid,integer,bigint,bigint,bigint,integer) FROM PUBLIC;
