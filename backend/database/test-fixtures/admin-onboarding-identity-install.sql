-- Synthetic trusted identity assertion consumption. Disposable CI only.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable verification installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_identity_verify_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_identity_verify_executor LOGIN PASSWORD 'ci_only_identity_verify_executor' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_identity_verify_executor;
CREATE TABLE fmr_onboarding.identity_verifications (
 proof_id uuid PRIMARY KEY,
 organization_id bigint NOT NULL,
 invitation_id uuid NOT NULL,
 membership_id bigint NOT NULL,
 user_id integer NOT NULL REFERENCES public.users(id),
 verified_at timestamptz NOT NULL,
 UNIQUE(organization_id,invitation_id),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES fmr_onboarding.invitations(organization_id,invitation_id),
 FOREIGN KEY(organization_id,membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
ALTER TABLE fmr_onboarding.identity_verifications OWNER TO fleet_master_ci;
REVOKE ALL ON fmr_onboarding.identity_verifications FROM PUBLIC;
CREATE FUNCTION fmr_onboarding.activate_verified_identity(p_proof uuid,p_invite uuid,p_org bigint,p_member bigint,p_user integer,p_email text,p_iat bigint,p_exp bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $activation$
DECLARE v record; v_now timestamptz; v_epoch bigint; n integer;
BEGIN
 IF session_user<>'fleet_master_identity_verify_executor' OR current_user<>'fleet_master_identity_verify_owner' THEN
  RAISE EXCEPTION 'Identity verification unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 v_epoch:=floor(extract(epoch FROM clock_timestamp()));
 IF p_proof IS NULL OR p_invite IS NULL OR p_org IS NULL OR p_org<=0 OR p_member IS NULL OR p_member<=0
 OR p_user IS NULL OR p_user<=0 OR p_email IS NULL OR octet_length(p_email) NOT BETWEEN 3 AND 254
 OR p_iat IS NULL OR p_exp IS NULL OR p_iat< v_epoch-300 OR p_iat>v_epoch OR p_exp<=v_epoch OR p_exp>p_iat+300 THEN
  RETURN jsonb_build_object('ok',false,'code','IDENTITY_VERIFICATION_DENIED');
 END IF;
 -- The verified identity is bound to a new-account registration, not merely
 -- to an accepted invitation for an existing account.
 SELECT u.id INTO v
 FROM fmr_onboarding.invitations i
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id)=(i.organization_id,i.accepted_membership_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=i.organization_id
 WHERE i.organization_id=p_org AND i.invitation_id=p_invite AND i.accepted_membership_id=p_member
 AND i.registered_user_id=p_user AND i.accepted_at IS NOT NULL AND i.revoked_at IS NULL
 AND i.email=p_email AND lower(btrim(u.email))=p_email AND u.id=p_user
 AND u.status='pending' AND u.role IS NULL AND u.employee_id IS NULL
 AND m.status='pending' AND m.employee_id=i.employee_id AND m.role=i.requested_role AND o.status='active'
 FOR UPDATE OF u FOR SHARE OF m,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','IDENTITY_VERIFICATION_DENIED'); END IF;
 -- No other pre-existing membership can become usable as a side effect.
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=p_user AND (organization_id,membership_id)<>(p_org,p_member)) THEN
  RETURN jsonb_build_object('ok',false,'code','IDENTITY_VERIFICATION_DENIED');
 END IF;
 v_now:=clock_timestamp();v_epoch:=floor(extract(epoch FROM v_now));
 IF p_exp<=v_epoch THEN RETURN jsonb_build_object('ok',false,'code','IDENTITY_VERIFICATION_DENIED'); END IF;
 INSERT INTO fmr_onboarding.identity_verifications(proof_id,organization_id,invitation_id,membership_id,user_id,verified_at)
 VALUES(p_proof,p_org,p_invite,p_member,p_user,v_now) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN jsonb_build_object('ok',false,'code','IDENTITY_VERIFICATION_DENIED'); END IF;
 UPDATE public.users SET status='approved' WHERE id=p_user AND status='pending' AND role IS NULL AND employee_id IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR p_exp<=floor(extract(epoch FROM clock_timestamp())) THEN
  RAISE EXCEPTION 'Identity verification lost authority' USING ERRCODE='FM001';
 END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'membershipId',p_member::text,'accountStatus','approved','membershipStatus','pending');
END $activation$;
REVOKE ALL ON FUNCTION fmr_onboarding.activate_verified_identity(uuid,uuid,bigint,bigint,integer,text,bigint,bigint) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_identity_verify_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_identity_verify_owner;
GRANT SELECT(id,email,status,role,employee_id),UPDATE(status) ON public.users TO fleet_master_identity_verify_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at) ON public.organization_memberships TO fleet_master_identity_verify_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_identity_verify_owner;
GRANT SELECT(organization_id,invitation_id,accepted_membership_id,registered_user_id,accepted_at,revoked_at,email,employee_id,requested_role) ON fmr_onboarding.invitations TO fleet_master_identity_verify_owner;
GRANT INSERT ON fmr_onboarding.identity_verifications TO fleet_master_identity_verify_owner;
ALTER FUNCTION fmr_onboarding.activate_verified_identity(uuid,uuid,bigint,bigint,integer,text,bigint,bigint) OWNER TO fleet_master_identity_verify_owner;
ALTER FUNCTION fmr_onboarding.activate_verified_identity(uuid,uuid,bigint,bigint,integer,text,bigint,bigint) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_identity_verify_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_identity_verify_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.activate_verified_identity(uuid,uuid,bigint,bigint,integer,text,bigint,bigint) TO fleet_master_identity_verify_executor;
COMMIT;
