-- Disposable CI only; no actual email transport or hosted worker.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres' OR current_setting('server_encoding')<>'UTF8' THEN
  RAISE EXCEPTION 'Disposable delivery processor installation only';
 END IF;
END $guard$;
CREATE ROLE fleet_master_delivery_worker_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE fleet_master_delivery_worker_executor LOGIN PASSWORD 'ci_only_delivery_worker_executor' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE fleet_master_assignment_test TO fleet_master_delivery_worker_executor;
ALTER TABLE fmr_onboarding.invitation_delivery
 ADD COLUMN state text NOT NULL DEFAULT 'queued',
 ADD COLUMN attempt_id uuid UNIQUE,
 ADD COLUMN claimed_at timestamptz,
 ADD COLUMN finished_at timestamptz,
 ADD CONSTRAINT delivery_state_consistency CHECK(
  (state='queued' AND attempt_id IS NULL AND claimed_at IS NULL AND finished_at IS NULL)
  OR (state='claimed' AND attempt_id IS NOT NULL AND claimed_at IS NOT NULL AND finished_at IS NULL)
  OR (state IN ('simulated_delivered','blocked','unconfirmed') AND attempt_id IS NOT NULL AND claimed_at IS NOT NULL AND finished_at IS NOT NULL AND finished_at>=claimed_at));
CREATE FUNCTION fmr_onboarding.claim_delivery(p_org bigint,p_invite uuid,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $claim$
DECLARE v record; n integer;
BEGIN
 IF session_user<>'fleet_master_delivery_worker_executor' OR current_user<>'fleet_master_delivery_worker_owner' THEN RAISE EXCEPTION 'Delivery worker unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_org IS NULL OR p_org<=0 OR p_invite IS NULL OR p_attempt IS NULL THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT d.key_id,d.nonce,d.auth_tag,d.ciphertext,i.email,i.credential_digest,i.expires_at INTO v
 FROM fmr_onboarding.invitation_delivery d
 JOIN fmr_onboarding.invitations i ON (i.organization_id,i.invitation_id)=(d.organization_id,d.invitation_id)
 JOIN public.organizations o ON o.organization_id=d.organization_id
 WHERE d.organization_id=p_org AND d.invitation_id=p_invite AND d.state='queued'
 AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>clock_timestamp() AND o.status='active'
 FOR UPDATE OF d FOR SHARE OF i,o;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 IF v.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE fmr_onboarding.invitation_delivery SET state='claimed',attempt_id=p_attempt,claimed_at=clock_timestamp()
 WHERE organization_id=p_org AND invitation_id=p_invite AND state='queued';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Delivery claim mismatch'; END IF;
 RETURN jsonb_build_object('ok',true,'organizationId',p_org::text,'invitationId',p_invite::text,'attemptId',p_attempt::text,
 'email',v.email,'digest',v.credential_digest,'expiresAt',to_char(v.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'envelope',jsonb_build_object('version',1,'keyId',v.key_id,'nonce',v.nonce,'tag',v.auth_tag,'ciphertext',v.ciphertext));
END $claim$;
CREATE FUNCTION fmr_onboarding.finish_delivery(p_org bigint,p_invite uuid,p_attempt uuid,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $finish$
DECLARE n integer;
BEGIN
 IF session_user<>'fleet_master_delivery_worker_executor' OR current_user<>'fleet_master_delivery_worker_owner' THEN RAISE EXCEPTION 'Delivery worker unavailable' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_org IS NULL OR p_invite IS NULL OR p_attempt IS NULL OR p_state IS NULL OR p_state NOT IN ('simulated_delivered','blocked','unconfirmed') THEN RETURN false; END IF;
 UPDATE fmr_onboarding.invitation_delivery SET state=p_state,finished_at=greatest(clock_timestamp(),claimed_at)
 WHERE organization_id=p_org AND invitation_id=p_invite AND attempt_id=p_attempt AND state='claimed';
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $finish$;
REVOKE ALL ON FUNCTION fmr_onboarding.claim_delivery(bigint,uuid,uuid), fmr_onboarding.finish_delivery(bigint,uuid,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_delivery_worker_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_delivery_worker_owner;
GRANT SELECT(organization_id,invitation_id,key_id,nonce,auth_tag,ciphertext,state,attempt_id,claimed_at,finished_at),UPDATE(state,attempt_id,claimed_at,finished_at) ON fmr_onboarding.invitation_delivery TO fleet_master_delivery_worker_owner;
GRANT SELECT(organization_id,invitation_id,email,credential_digest,expires_at,revoked_at,accepted_at),UPDATE(accepted_at) ON fmr_onboarding.invitations TO fleet_master_delivery_worker_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_delivery_worker_owner;
ALTER FUNCTION fmr_onboarding.claim_delivery(bigint,uuid,uuid) OWNER TO fleet_master_delivery_worker_owner;
ALTER FUNCTION fmr_onboarding.finish_delivery(bigint,uuid,uuid,text) OWNER TO fleet_master_delivery_worker_owner;
ALTER FUNCTION fmr_onboarding.claim_delivery(bigint,uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION fmr_onboarding.finish_delivery(bigint,uuid,uuid,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_delivery_worker_owner;
-- The existing tenant-admin list capability reads metadata only.
GRANT SELECT(organization_id,invitation_id,state,queued_at,claimed_at,finished_at) ON fmr_onboarding.invitation_delivery TO fleet_master_invitation_owner;
GRANT USAGE ON SCHEMA fmr_onboarding TO fleet_master_delivery_worker_executor;
GRANT EXECUTE ON FUNCTION fmr_onboarding.claim_delivery(bigint,uuid,uuid), fmr_onboarding.finish_delivery(bigint,uuid,uuid,text) TO fleet_master_delivery_worker_executor;
COMMIT;
