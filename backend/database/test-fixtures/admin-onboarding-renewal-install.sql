-- Disposable CI only. Preserve expired generations and issue a fresh credential.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable credential renewal installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_renewal_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
ALTER TABLE fmr_onboarding.invitations
 ADD COLUMN superseded_at timestamptz,
 ADD COLUMN renewed_from_invitation_id uuid,
 ADD CONSTRAINT invitation_superseded_only_expired CHECK(superseded_at IS NULL OR (superseded_at>=expires_at AND accepted_at IS NULL AND revoked_at IS NULL)),
 ADD CONSTRAINT invitation_renewal_not_self CHECK(renewed_from_invitation_id IS NULL OR renewed_from_invitation_id<>invitation_id),
 ADD CONSTRAINT invitation_one_successor UNIQUE(organization_id,renewed_from_invitation_id),
 ADD FOREIGN KEY(organization_id,renewed_from_invitation_id) REFERENCES fmr_onboarding.invitations(organization_id,invitation_id);
ALTER TABLE fmr_onboarding.invitations DROP CONSTRAINT invitations_organization_id_employee_id_key;
CREATE UNIQUE INDEX invitation_current_employee_reservation ON fmr_onboarding.invitations(organization_id,employee_id) WHERE superseded_at IS NULL;
ALTER TABLE fmr_onboarding.email_challenges
 ADD COLUMN superseded_at timestamptz,
 ADD COLUMN renewed_from_challenge_id uuid REFERENCES fmr_onboarding.email_challenges(challenge_id),
 ADD CONSTRAINT challenge_superseded_only_expired CHECK(superseded_at IS NULL OR (superseded_at>=expires_at AND consumed_at IS NULL AND revoked_at IS NULL)),
 ADD CONSTRAINT challenge_renewal_not_self CHECK(renewed_from_challenge_id IS NULL OR renewed_from_challenge_id<>challenge_id),
 ADD CONSTRAINT challenge_one_successor UNIQUE(renewed_from_challenge_id);
ALTER TABLE fmr_onboarding.email_challenges DROP CONSTRAINT email_challenges_organization_id_invitation_id_key;
CREATE UNIQUE INDEX challenge_current_invitation ON fmr_onboarding.email_challenges(organization_id,invitation_id) WHERE superseded_at IS NULL;

CREATE FUNCTION fmr_onboarding.renew_invitation(p_sid uuid,p_user integer,p_org bigint,p_old uuid,p_new uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $renew$
DECLARE a record; v record; v_at timestamptz; n integer;
BEGIN
 IF session_user<>'fleet_master_invitation_executor' OR current_user<>'fleet_master_renewal_owner' THEN RAISE EXCEPTION 'Invitation renewal unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_old IS NULL OR p_new IS NULL OR p_old=p_new OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 SELECT m.membership_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id JOIN public.organizations o ON o.organization_id=m.organization_id
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND u.status='approved' AND o.status='active'
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 SELECT i.email,i.employee_id,i.requested_role,i.credential_digest,i.expires_at INTO v
 FROM fmr_onboarding.invitations i
 WHERE i.organization_id=p_org AND i.invitation_id=p_old AND i.expires_at<=clock_timestamp()
 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.superseded_at IS NULL
 FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 IF v.credential_digest=p_digest OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE organization_id=p_org AND employee_id=v.employee_id)
 OR EXISTS(SELECT 1 FROM fmr_onboarding.invitation_delivery WHERE organization_id=p_org AND invitation_id=p_old AND state IN ('claimed','unconfirmed'))
 THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 v_at:=clock_timestamp();
 UPDATE fmr_onboarding.invitations SET superseded_at=v_at WHERE organization_id=p_org AND invitation_id=p_old AND superseded_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Invitation renewal lost ownership' USING ERRCODE='FM001'; END IF;
 INSERT INTO fmr_onboarding.invitations(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at,renewed_from_invitation_id)
 VALUES(p_org,p_new,a.membership_id,v.email,v.employee_id,v.requested_role,p_digest,v_at,v_at+interval '24 hours',p_old) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Invitation renewal reservation conflict' USING ERRCODE='FM001'; END IF;
 PERFORM 1 FROM public.user_sessions WHERE id=p_sid AND user_id=p_user AND organization_id=p_org AND membership_id=a.membership_id
 AND credential_kind='legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation renewal authority expired' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'previousId',p_old::text,'invitationId',p_new::text,'email',v.email,
 'expiresAt',to_char((v_at+interval '24 hours') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $renew$;

CREATE FUNCTION fmr_onboarding.renew_email_challenge(p_org bigint,p_old uuid,p_new uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $renew$
DECLARE v record; v_at timestamptz; n integer;
BEGIN
 IF session_user<>'fleet_master_email_challenge_issuer' OR current_user<>'fleet_master_renewal_owner' THEN RAISE EXCEPTION 'Verification renewal unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_org IS NULL OR p_org<=0 OR p_old IS NULL OR p_new IS NULL OR p_old=p_new OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 SELECT c.invitation_id,c.membership_id,c.user_id,c.email,c.credential_digest,c.expires_at INTO v
 FROM fmr_onboarding.email_challenges c
 JOIN fmr_onboarding.invitations i ON (i.organization_id,i.invitation_id)=(c.organization_id,c.invitation_id)
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id)=(c.organization_id,c.membership_id)
 JOIN public.users u ON u.id=c.user_id AND u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=c.organization_id
 WHERE c.organization_id=p_org AND c.challenge_id=p_old AND c.expires_at<=clock_timestamp()
 AND c.consumed_at IS NULL AND c.revoked_at IS NULL AND c.superseded_at IS NULL
 AND i.registered_user_id=c.user_id AND i.accepted_membership_id=c.membership_id AND i.accepted_at IS NOT NULL AND i.revoked_at IS NULL
 AND i.email=c.email AND c.email=lower(btrim(u.email)) AND c.email LIKE '%@example.invalid'
 AND u.status='pending' AND u.role IS NULL AND u.employee_id IS NULL
 AND m.status='pending' AND m.employee_id=i.employee_id AND m.role=i.requested_role AND o.status='active'
 FOR UPDATE OF c,u FOR SHARE OF i,m,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 IF v.credential_digest=p_digest OR EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v.user_id AND (organization_id,membership_id)<>(p_org,v.membership_id)) THEN RETURN jsonb_build_object('ok',false,'code','CREDENTIAL_RENEWAL_DENIED'); END IF;
 v_at:=clock_timestamp();
 UPDATE fmr_onboarding.email_challenges SET superseded_at=v_at WHERE challenge_id=p_old AND organization_id=p_org AND superseded_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Verification renewal lost ownership' USING ERRCODE='FM001'; END IF;
 INSERT INTO fmr_onboarding.email_challenges(challenge_id,organization_id,invitation_id,membership_id,user_id,email,credential_digest,issued_at,expires_at,renewed_from_challenge_id)
 VALUES(p_new,p_org,v.invitation_id,v.membership_id,v.user_id,v.email,p_digest,v_at,v_at+interval '10 minutes',p_old) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Verification renewal reservation conflict' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'previousId',p_old::text,'challengeId',p_new::text,'email',v.email,
 'expiresAt',to_char((v_at+interval '10 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $renew$;
REVOKE ALL ON FUNCTION fmr_onboarding.renew_invitation(uuid,integer,bigint,uuid,uuid,text),fmr_onboarding.renew_email_challenge(bigint,uuid,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_renewal_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_renewal_owner;
GRANT SELECT(id,email,status,role,employee_id),UPDATE(firstname) ON public.users TO fleet_master_renewal_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_renewal_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at) ON public.organization_memberships TO fleet_master_renewal_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_renewal_owner;
GRANT SELECT(organization_id,invitation_id,email,employee_id,requested_role,credential_digest,expires_at,accepted_at,revoked_at,superseded_at,registered_user_id,accepted_membership_id),
 INSERT(organization_id,invitation_id,actor_membership_id,email,employee_id,requested_role,credential_digest,issued_at,expires_at,renewed_from_invitation_id),UPDATE(superseded_at) ON fmr_onboarding.invitations TO fleet_master_renewal_owner;
GRANT SELECT(organization_id,invitation_id,state) ON fmr_onboarding.invitation_delivery TO fleet_master_renewal_owner;
GRANT SELECT(challenge_id,organization_id,invitation_id,membership_id,user_id,email,credential_digest,expires_at,consumed_at,revoked_at,superseded_at),
 INSERT(challenge_id,organization_id,invitation_id,membership_id,user_id,email,credential_digest,issued_at,expires_at,renewed_from_challenge_id),UPDATE(superseded_at) ON fmr_onboarding.email_challenges TO fleet_master_renewal_owner;
ALTER FUNCTION fmr_onboarding.renew_invitation(uuid,integer,bigint,uuid,uuid,text) OWNER TO fleet_master_renewal_owner;
ALTER FUNCTION fmr_onboarding.renew_email_challenge(bigint,uuid,uuid,text) OWNER TO fleet_master_renewal_owner;
ALTER FUNCTION fmr_onboarding.renew_invitation(uuid,integer,bigint,uuid,uuid,text) SECURITY DEFINER;
ALTER FUNCTION fmr_onboarding.renew_email_challenge(bigint,uuid,uuid,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_renewal_owner;
GRANT SELECT(superseded_at,renewed_from_invitation_id) ON fmr_onboarding.invitations TO fleet_master_invitation_owner;
GRANT EXECUTE ON FUNCTION fmr_onboarding.renew_invitation(uuid,integer,bigint,uuid,uuid,text) TO fleet_master_invitation_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.renew_email_challenge(bigint,uuid,uuid,text) TO fleet_master_email_challenge_issuer;
COMMIT;
