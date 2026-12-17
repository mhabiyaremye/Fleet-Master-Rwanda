-- Disposable CI only; not a migration and not a hosted capability.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' OR current_setting('server_encoding')<>'UTF8' THEN
  RAISE EXCEPTION 'Disposable acceptance installation only';
 END IF;
END $guard$;
CREATE ROLE fleet_master_invite_accept_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_invite_accept_executor LOGIN PASSWORD 'ci_only_invite_accept_executor' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_invite_accept_executor;
CREATE FUNCTION fmr_onboarding.accept_existing(p_sid uuid,p_user integer,p_source_org bigint,p_invite uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $accept$
DECLARE a record; v record; v_membership bigint; v_at timestamptz; v_count integer;
BEGIN
 IF session_user<>'fleet_master_invite_accept_executor' OR current_user<>'fleet_master_invite_accept_owner' THEN
  RAISE EXCEPTION 'Invitation acceptance unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_source_org IS NULL OR p_source_org<=0 OR p_invite IS NULL
 OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN
  RETURN jsonb_build_object('ok',false,'code','INVITATION_ACCEPTANCE_DENIED');
 END IF;
 -- The source is an existing authenticated organization session. The target
 -- organization is derived only from the invitation, not from caller input.
 SELECT lower(btrim(u.email)) AS email INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_source_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role IS NOT NULL AND m.employee_id IS NOT NULL AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_ACCEPTANCE_DENIED'); END IF;
 SELECT i.organization_id,i.employee_id,i.requested_role,i.expires_at INTO v
 FROM fmr_onboarding.invitations i JOIN public.organizations o ON o.organization_id=i.organization_id
 WHERE i.invitation_id=p_invite AND i.credential_digest=p_digest AND i.email=a.email
 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp()
 AND o.status='active'
 FOR UPDATE OF i FOR SHARE OF o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_ACCEPTANCE_DENIED'); END IF;
 -- Both organization/user and organization/employee uniqueness are enforced
 -- by the actual membership constraints. Nothing grants an approved role.
 INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status)
 VALUES(v.organization_id,p_user,v.employee_id,v.requested_role,'pending') ON CONFLICT DO NOTHING
 RETURNING membership_id INTO v_membership;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_ACCEPTANCE_DENIED'); END IF;
 v_at:=clock_timestamp();
 IF v.expires_at<=v_at THEN RAISE EXCEPTION 'Invitation expired during acceptance' USING ERRCODE='FM001'; END IF;
 UPDATE fmr_onboarding.invitations SET accepted_at=v_at,accepted_membership_id=v_membership
 WHERE organization_id=v.organization_id AND invitation_id=p_invite AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>v_at;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Invitation acceptance mismatch'; END IF;
 PERFORM 1 FROM public.user_sessions WHERE id=p_sid AND user_id=p_user AND organization_id=p_source_org
 AND credential_kind='legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'invitationId',p_invite::text,'organizationId',v.organization_id::text,
 'membershipId',v_membership::text,'status','pending');
END $accept$;
REVOKE ALL ON FUNCTION fmr_onboarding.accept_existing(uuid,integer,bigint,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_invite_accept_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_invite_accept_owner;
GRANT SELECT(id,email,status),UPDATE(firstname) ON public.users TO fleet_master_invite_accept_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_invite_accept_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at),INSERT(organization_id,user_id,employee_id,role,status) ON public.organization_memberships TO fleet_master_invite_accept_owner;
GRANT USAGE ON SEQUENCE public.organization_memberships_membership_id_seq TO fleet_master_invite_accept_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_invite_accept_owner;
GRANT SELECT(organization_id,invitation_id,email,employee_id,requested_role,credential_digest,expires_at,revoked_at,accepted_at),UPDATE(accepted_at,accepted_membership_id) ON fmr_onboarding.invitations TO fleet_master_invite_accept_owner;
ALTER FUNCTION fmr_onboarding.accept_existing(uuid,integer,bigint,uuid,text) OWNER TO fleet_master_invite_accept_owner;
ALTER FUNCTION fmr_onboarding.accept_existing(uuid,integer,bigint,uuid,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_invite_accept_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_invite_accept_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.accept_existing(uuid,integer,bigint,uuid,text) TO fleet_master_invite_accept_executor;
COMMIT;
