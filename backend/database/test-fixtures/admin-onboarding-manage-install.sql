-- CI-only extension of the invitation issuer. No application migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' THEN
  RAISE EXCEPTION 'Disposable invitation installation only';
 END IF;
END $guard$;
ALTER TABLE fmr_onboarding.invitations ADD COLUMN revoked_at timestamptz,
 ADD COLUMN revoked_by_membership_id bigint,
 ADD COLUMN accepted_at timestamptz,
 ADD COLUMN accepted_membership_id bigint,
 ADD CONSTRAINT invitation_acceptance_pair CHECK ((accepted_at IS NULL)=(accepted_membership_id IS NULL)),
 ADD CONSTRAINT invitation_terminal_exclusive CHECK (accepted_at IS NULL OR revoked_at IS NULL),
 ADD FOREIGN KEY(organization_id,accepted_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 ADD CONSTRAINT invitation_revocation_pair CHECK ((revoked_at IS NULL)=(revoked_by_membership_id IS NULL)),
 ADD FOREIGN KEY(organization_id,revoked_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id);
CREATE FUNCTION fmr_onboarding.manage(p_sid uuid,p_user integer,p_org bigint,p_action text,p_id uuid,p_after uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $manage$
DECLARE a record; v_rows jsonb; v_next uuid; v_at timestamptz; v_count integer;
BEGIN
 IF session_user<>'fleet_master_invitation_executor' OR current_user<>'fleet_master_invitation_owner' THEN
  RAISE EXCEPTION 'Invitation capability unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0
 OR p_action IS NULL OR p_action NOT IN ('list','revoke')
 OR (p_action='list' AND p_id IS NOT NULL) OR (p_action='revoke' AND (p_id IS NULL OR p_after IS NOT NULL)) THEN
  RETURN jsonb_build_object('ok',false,'code','INVALID_INVITATION_INPUT');
 END IF;
 SELECT m.membership_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','ONBOARDING_ACCESS_DENIED'); END IF;
 IF p_action='revoke' THEN
  UPDATE fmr_onboarding.invitations SET revoked_at=clock_timestamp(),revoked_by_membership_id=a.membership_id
  WHERE organization_id=p_org AND invitation_id=p_id AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at>clock_timestamp();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count=0 THEN
   IF NOT EXISTS(SELECT 1 FROM fmr_onboarding.invitations WHERE organization_id=p_org AND invitation_id=p_id) THEN
    RETURN jsonb_build_object('ok',false,'code','INVITATION_NOT_FOUND');
   END IF;
   RETURN jsonb_build_object('ok',false,'code','INVITATION_CONFLICT');
  END IF;
 ELSE
  v_at:=clock_timestamp();
  WITH candidates AS (
   SELECT i.invitation_id,i.email,i.employee_id,i.requested_role,i.issued_at,i.expires_at,i.revoked_at,i.accepted_at,i.superseded_at,i.renewed_from_invitation_id,
    COALESCE(d.state,'not_queued') AS delivery_state,d.queued_at,d.claimed_at,d.finished_at
   FROM fmr_onboarding.invitations i
   LEFT JOIN fmr_onboarding.invitation_delivery d ON (d.organization_id,d.invitation_id)=(i.organization_id,i.invitation_id)
   WHERE i.organization_id=p_org AND (p_after IS NULL OR i.invitation_id>p_after)
   ORDER BY i.invitation_id LIMIT 26
  ), visible AS (SELECT * FROM candidates ORDER BY invitation_id LIMIT 25)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('invitationId',invitation_id::text,'email',email,'employeeId',employee_id,'role',requested_role,
   'issuedAt',to_char(issued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'supersededAt',to_char(superseded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'renewedFromId',renewed_from_invitation_id::text,
   'renewalEligible',accepted_at IS NULL AND revoked_at IS NULL AND superseded_at IS NULL AND expires_at<=v_at AND delivery_state NOT IN ('claimed','unconfirmed'),
   'deliveryStatus',delivery_state,
   'deliveryQueuedAt',to_char(queued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'deliveryClaimedAt',to_char(claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'deliveryFinishedAt',to_char(finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'status',CASE WHEN accepted_at IS NOT NULL THEN 'accepted' WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at<=v_at THEN 'expired' ELSE 'pending' END) ORDER BY invitation_id),'[]'::jsonb),
   CASE WHEN (SELECT count(*) FROM candidates)>25 THEN (array_agg(invitation_id ORDER BY invitation_id DESC))[1] ELSE NULL END
  INTO v_rows,v_next FROM visible;
 END IF;
 PERFORM 1 FROM public.user_sessions WHERE id=p_sid AND user_id=p_user AND organization_id=p_org AND membership_id=a.membership_id
 AND credential_kind='legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation authority expired' USING ERRCODE='FM001'; END IF;
 IF p_action='revoke' THEN RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'invitationId',p_id::text,'status','revoked'); END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'rows',v_rows,'nextCursor',v_next::text);
END $manage$;
REVOKE ALL ON FUNCTION fmr_onboarding.manage(uuid,integer,bigint,text,uuid,uuid) FROM PUBLIC;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_invitation_owner;
GRANT SELECT(organization_id,invitation_id,email,employee_id,requested_role,issued_at,expires_at,revoked_at,accepted_at),UPDATE(revoked_at,revoked_by_membership_id) ON fmr_onboarding.invitations TO fleet_master_invitation_owner;
ALTER FUNCTION fmr_onboarding.manage(uuid,integer,bigint,text,uuid,uuid) OWNER TO fleet_master_invitation_owner;
ALTER FUNCTION fmr_onboarding.manage(uuid,integer,bigint,text,uuid,uuid) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_invitation_owner;
GRANT EXECUTE ON FUNCTION fmr_onboarding.manage(uuid,integer,bigint,text,uuid,uuid) TO fleet_master_invitation_executor;
COMMIT;
