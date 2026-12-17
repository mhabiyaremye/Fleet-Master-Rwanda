-- Disposable CI only: one-time email verification challenge; no live transport.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' OR current_setting('server_encoding')<>'UTF8' THEN
  RAISE EXCEPTION 'Disposable email verification installation only';
 END IF;
END $guard$;
CREATE ROLE fleet_master_email_challenge_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_email_challenge_issuer LOGIN PASSWORD 'ci_only_email_challenge_issuer' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_email_challenge_consumer LOGIN PASSWORD 'ci_only_email_challenge_consumer' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_email_challenge_issuer,fleet_master_email_challenge_consumer;
CREATE TABLE fmr_onboarding.email_challenges (
 challenge_id uuid PRIMARY KEY,
 organization_id bigint NOT NULL,
 invitation_id uuid NOT NULL,
 membership_id bigint NOT NULL,
 user_id integer NOT NULL REFERENCES public.users(id),
 email text NOT NULL,
 credential_digest text NOT NULL UNIQUE CHECK(credential_digest ~ '^[0-9a-f]{64}$'),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=issued_at+interval '10 minutes'),
 consumed_at timestamptz CHECK(consumed_at>=issued_at AND consumed_at<expires_at),
 revoked_at timestamptz CHECK(revoked_at>=issued_at),
 CHECK(consumed_at IS NULL OR revoked_at IS NULL),
 UNIQUE(organization_id,invitation_id),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES fmr_onboarding.invitations(organization_id,invitation_id),
 FOREIGN KEY(organization_id,membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
ALTER TABLE fmr_onboarding.email_challenges OWNER TO fleet_master_ci;
REVOKE ALL ON fmr_onboarding.email_challenges FROM PUBLIC;
CREATE FUNCTION fmr_onboarding.issue_email_challenge(p_org bigint,p_invite uuid,p_challenge uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $issue$
DECLARE v record; v_at timestamptz; n integer;
BEGIN
 IF session_user<>'fleet_master_email_challenge_issuer' OR current_user<>'fleet_master_email_challenge_owner' THEN RAISE EXCEPTION 'Email challenge issuance unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_org IS NULL OR p_org<=0 OR p_invite IS NULL OR p_challenge IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 SELECT u.id AS user_id,m.membership_id,i.email INTO v
 FROM fmr_onboarding.invitations i
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id)=(i.organization_id,i.accepted_membership_id)
 JOIN public.users u ON u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=i.organization_id
 WHERE i.organization_id=p_org AND i.invitation_id=p_invite AND i.registered_user_id=u.id
 AND i.accepted_at IS NOT NULL AND i.revoked_at IS NULL AND i.email=lower(btrim(u.email))
 AND i.email LIKE '%@example.invalid' AND u.status='pending' AND u.role IS NULL AND u.employee_id IS NULL
 AND m.status='pending' AND m.employee_id=i.employee_id AND m.role=i.requested_role AND o.status='active'
 FOR UPDATE OF u FOR SHARE OF m,o,i;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v.user_id AND (organization_id,membership_id)<>(p_org,v.membership_id)) THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 v_at:=clock_timestamp();
 INSERT INTO fmr_onboarding.email_challenges(challenge_id,organization_id,invitation_id,membership_id,user_id,email,credential_digest,issued_at,expires_at)
 VALUES(p_challenge,p_org,p_invite,v.membership_id,v.user_id,v.email,p_digest,v_at,v_at+interval '10 minutes') ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 RETURN jsonb_build_object('ok',true,'challengeId',p_challenge::text,'organizationId',p_org::text,'invitationId',p_invite::text,'email',v.email,
 'expiresAt',to_char((v_at+interval '10 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $issue$;
CREATE FUNCTION fmr_onboarding.consume_email_challenge(p_challenge uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $consume$
DECLARE v record; v_at timestamptz; n integer;
BEGIN
 IF session_user<>'fleet_master_email_challenge_consumer' OR current_user<>'fleet_master_email_challenge_owner' THEN RAISE EXCEPTION 'Email challenge consumption unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_challenge IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 SELECT c.organization_id,c.invitation_id,c.membership_id,c.user_id,c.expires_at INTO v
 FROM fmr_onboarding.email_challenges c
 JOIN fmr_onboarding.invitations i ON (i.organization_id,i.invitation_id)=(c.organization_id,c.invitation_id)
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id)=(c.organization_id,c.membership_id)
 JOIN public.users u ON u.id=c.user_id AND u.id=m.user_id
 JOIN public.organizations o ON o.organization_id=c.organization_id
 WHERE c.challenge_id=p_challenge AND c.credential_digest=p_digest AND c.consumed_at IS NULL AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
 AND i.registered_user_id=c.user_id AND i.accepted_membership_id=c.membership_id AND i.accepted_at IS NOT NULL AND i.revoked_at IS NULL
 AND i.email=c.email AND c.email=lower(btrim(u.email)) AND c.email LIKE '%@example.invalid'
 AND u.status='pending' AND u.role IS NULL AND u.employee_id IS NULL
 AND m.status='pending' AND m.employee_id=i.employee_id AND m.role=i.requested_role AND o.status='active'
 FOR UPDATE OF c,u FOR SHARE OF m,o,i;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 IF EXISTS(SELECT 1 FROM public.organization_memberships WHERE user_id=v.user_id AND (organization_id,membership_id)<>(v.organization_id,v.membership_id)) THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 v_at:=clock_timestamp();
 IF v.expires_at<=v_at THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 INSERT INTO fmr_onboarding.identity_verifications(proof_id,organization_id,invitation_id,membership_id,user_id,verified_at)
 VALUES(p_challenge,v.organization_id,v.invitation_id,v.membership_id,v.user_id,v_at) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN jsonb_build_object('ok',false,'code','EMAIL_CHALLENGE_DENIED'); END IF;
 UPDATE public.users SET status='approved' WHERE id=v.user_id AND status='pending' AND role IS NULL AND employee_id IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Identity activation lost authority' USING ERRCODE='FM001'; END IF;
 UPDATE fmr_onboarding.email_challenges SET consumed_at=v_at WHERE challenge_id=p_challenge AND consumed_at IS NULL AND revoked_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR v.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Email challenge lost authority' USING ERRCODE='FM001'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',v.organization_id::text,'membershipId',v.membership_id::text,'accountStatus','approved','membershipStatus','pending');
END $consume$;
REVOKE ALL ON FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text),fmr_onboarding.consume_email_challenge(uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_email_challenge_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_email_challenge_owner;
GRANT SELECT(id,email,status,role,employee_id),UPDATE(status) ON public.users TO fleet_master_email_challenge_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at) ON public.organization_memberships TO fleet_master_email_challenge_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_email_challenge_owner;
GRANT SELECT(organization_id,invitation_id,registered_user_id,accepted_membership_id,accepted_at,revoked_at,email,employee_id,requested_role),UPDATE(accepted_at) ON fmr_onboarding.invitations TO fleet_master_email_challenge_owner;
GRANT SELECT(challenge_id,organization_id,invitation_id,membership_id,user_id,email,credential_digest,issued_at,expires_at,consumed_at,revoked_at),INSERT,UPDATE(consumed_at) ON fmr_onboarding.email_challenges TO fleet_master_email_challenge_owner;
GRANT INSERT ON fmr_onboarding.identity_verifications TO fleet_master_email_challenge_owner;
ALTER FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text) OWNER TO fleet_master_email_challenge_owner;
ALTER FUNCTION fmr_onboarding.consume_email_challenge(uuid,text) OWNER TO fleet_master_email_challenge_owner;
ALTER FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text) SECURITY DEFINER;
ALTER FUNCTION fmr_onboarding.consume_email_challenge(uuid,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_email_challenge_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_email_challenge_issuer,fleet_master_email_challenge_consumer;
GRANT EXECUTE ON FUNCTION fmr_onboarding.issue_email_challenge(bigint,uuid,uuid,text) TO fleet_master_email_challenge_issuer;
GRANT EXECUTE ON FUNCTION fmr_onboarding.consume_email_challenge(uuid,text) TO fleet_master_email_challenge_consumer;
COMMIT;
