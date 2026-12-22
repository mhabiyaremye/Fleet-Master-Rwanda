-- Disposable CI-only capability. No application migration or runtime mount.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' OR current_setting('server_encoding')<>'UTF8' THEN
  RAISE EXCEPTION 'Disposable invitation installation only';
 END IF;
END $guard$;
CREATE ROLE fleet_master_invitation_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_invitation_executor LOGIN PASSWORD 'ci_only_invitation_executor' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_invitation_executor;
CREATE SCHEMA fmr_onboarding AUTHORIZATION fleet_master_ci;
REVOKE ALL ON SCHEMA fmr_onboarding FROM PUBLIC;
CREATE TABLE fmr_onboarding.invitations (
 organization_id bigint NOT NULL,
 invitation_id uuid NOT NULL,
 actor_membership_id bigint NOT NULL,
 email text NOT NULL CHECK(octet_length(email) BETWEEN 3 AND 254 AND email=lower(email)),
 employee_id text NOT NULL CHECK(octet_length(employee_id) BETWEEN 1 AND 128 AND employee_id=btrim(employee_id)),
 requested_role text NOT NULL CHECK(requested_role IN ('Driver','Fleet Manager','Finance Manager')),
 credential_digest text NOT NULL UNIQUE CHECK(credential_digest ~ '^[0-9a-f]{64}$'),
 issued_tx xid8 NOT NULL DEFAULT pg_current_xact_id(),
 issued_at timestamptz NOT NULL,expires_at timestamptz NOT NULL CHECK(expires_at=issued_at+interval '24 hours'),
 PRIMARY KEY(organization_id,invitation_id),
 UNIQUE(organization_id,employee_id),
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
ALTER TABLE fmr_onboarding.invitations OWNER TO fleet_master_ci;
REVOKE ALL ON fmr_onboarding.invitations FROM PUBLIC;
CREATE FUNCTION fmr_onboarding.issue(p_sid uuid,p_user integer,p_org bigint,p_invite uuid,p_email text,p_employee text,p_role text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $issue$
DECLARE a record; v_at timestamptz; v_count integer;
BEGIN
 IF session_user<>'fleet_master_invitation_executor' OR current_user<>'fleet_master_invitation_owner' THEN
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
 SELECT m.membership_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','ONBOARDING_ACCESS_DENIED'); END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id=p_org AND employee_id=p_employee) THEN
  RETURN jsonb_build_object('ok',false,'code','INVITATION_CONFLICT');
 END IF;
 v_at:=clock_timestamp();
 INSERT INTO fmr_onboarding.invitations(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at)
 VALUES(p_org,p_invite,a.membership_id,p_email,p_employee,p_role,p_digest,v_at,v_at+interval '24 hours') ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_CONFLICT'); END IF;
 PERFORM 1 FROM public.user_sessions WHERE id=p_sid AND user_id=p_user AND organization_id=p_org AND membership_id=a.membership_id
 AND credential_kind='legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'invitationId',p_invite::text,
 'actorMembershipId',a.membership_id::text,'expiresAt',to_char((v_at+interval '24 hours') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $issue$;
REVOKE ALL ON FUNCTION fmr_onboarding.issue(uuid,integer,bigint,uuid,text,text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_invitation_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_invitation_owner;
GRANT SELECT(id,status),UPDATE(firstname) ON public.users TO fleet_master_invitation_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_invitation_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at) ON public.organization_memberships TO fleet_master_invitation_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_invitation_owner;
GRANT INSERT ON fmr_onboarding.invitations TO fleet_master_invitation_owner;
ALTER FUNCTION fmr_onboarding.issue(uuid,integer,bigint,uuid,text,text,text,text) OWNER TO fleet_master_invitation_owner;
ALTER FUNCTION fmr_onboarding.issue(uuid,integer,bigint,uuid,text,text,text,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_invitation_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_invitation_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.issue(uuid,integer,bigint,uuid,text,text,text,text) TO fleet_master_invitation_executor;
COMMIT;
