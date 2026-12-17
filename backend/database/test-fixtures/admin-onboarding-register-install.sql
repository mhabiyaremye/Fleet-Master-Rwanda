-- Disposable CI only. This is not an application migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable registration installation only'; END IF;
END $guard$;
ALTER TABLE fmr_onboarding.invitations ADD COLUMN registered_user_id integer REFERENCES public.users(id),
 ADD CONSTRAINT invitation_registration_provenance CHECK (registered_user_id IS NULL OR accepted_membership_id IS NOT NULL);
CREATE ROLE fleet_master_invite_register_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_invite_register_executor LOGIN PASSWORD 'ci_only_invite_register_executor' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_invite_register_executor;
CREATE FUNCTION fmr_onboarding.register_new(p_invite uuid,p_digest text,p_first text,p_last text,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $register$
DECLARE v record; v_user integer; v_membership bigint; v_at timestamptz; v_count integer;
BEGIN
 IF session_user<>'fleet_master_invite_register_executor' OR current_user<>'fleet_master_invite_register_owner' THEN
  RAISE EXCEPTION 'Invitation registration unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_invite IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
 OR p_first IS NULL OR octet_length(p_first) NOT BETWEEN 1 AND 200 OR p_first<>btrim(p_first) OR p_first COLLATE "C" ~ '[[:cntrl:]]'
 OR p_last IS NULL OR octet_length(p_last) NOT BETWEEN 1 AND 200 OR p_last<>btrim(p_last) OR p_last COLLATE "C" ~ '[[:cntrl:]]'
 OR p_hash IS NULL OR p_hash !~ '^[$]2[ab][$]12[$][./A-Za-z0-9]{53}$' THEN
  RETURN jsonb_build_object('ok',false,'code','INVITATION_REGISTRATION_DENIED');
 END IF;
 SELECT i.organization_id,i.email,i.employee_id,i.requested_role,i.expires_at INTO v
 FROM fmr_onboarding.invitations i JOIN public.organizations o ON o.organization_id=i.organization_id
 WHERE i.invitation_id=p_invite AND i.credential_digest=p_digest
 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp() AND o.status='active'
 FOR UPDATE OF i FOR SHARE OF o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_REGISTRATION_DENIED'); END IF;
 -- Neither global role nor global employee ID is inferred from a tenant invite.
 -- Both account and membership are pending. No existing identity is modified.
 INSERT INTO public.users(email,password,firstname,lastname,role,employee_id,status)
 VALUES(v.email,p_hash,p_first,p_last,NULL,NULL,'pending') ON CONFLICT DO NOTHING
 RETURNING id INTO v_user;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','INVITATION_REGISTRATION_DENIED'); END IF;
 INSERT INTO public.organization_memberships(organization_id,user_id,employee_id,role,status)
 VALUES(v.organization_id,v_user,v.employee_id,v.requested_role,'pending') ON CONFLICT DO NOTHING
 RETURNING membership_id INTO v_membership;
 IF NOT FOUND THEN RAISE EXCEPTION 'Registration membership conflict' USING ERRCODE='FM001'; END IF;
 v_at:=clock_timestamp();
 IF v.expires_at<=v_at THEN RAISE EXCEPTION 'Invitation expired during registration' USING ERRCODE='FM001'; END IF;
 UPDATE fmr_onboarding.invitations SET accepted_at=v_at,accepted_membership_id=v_membership,registered_user_id=v_user
 WHERE organization_id=v.organization_id AND invitation_id=p_invite AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>v_at;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Invitation registration mismatch'; END IF;
 RETURN jsonb_build_object('ok',true,'invitationId',p_invite::text,'organizationId',v.organization_id::text,
 'membershipId',v_membership::text,'status','pending');
END $register$;
REVOKE ALL ON FUNCTION fmr_onboarding.register_new(uuid,text,text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_invite_register_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_invite_register_owner;
GRANT SELECT(id),INSERT(email,password,firstname,lastname,role,employee_id,status) ON public.users TO fleet_master_invite_register_owner;
GRANT USAGE ON SEQUENCE public.users_id_seq TO fleet_master_invite_register_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_invite_register_owner;
GRANT SELECT(membership_id),INSERT(organization_id,user_id,employee_id,role,status) ON public.organization_memberships TO fleet_master_invite_register_owner;
GRANT USAGE ON SEQUENCE public.organization_memberships_membership_id_seq TO fleet_master_invite_register_owner;
GRANT SELECT(organization_id,invitation_id,email,employee_id,requested_role,credential_digest,expires_at,revoked_at,accepted_at),UPDATE(accepted_at,accepted_membership_id,registered_user_id) ON fmr_onboarding.invitations TO fleet_master_invite_register_owner;
ALTER FUNCTION fmr_onboarding.register_new(uuid,text,text,text,text) OWNER TO fleet_master_invite_register_owner;
ALTER FUNCTION fmr_onboarding.register_new(uuid,text,text,text,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_invite_register_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_invite_register_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.register_new(uuid,text,text,text,text) TO fleet_master_invite_register_executor;
COMMIT;
