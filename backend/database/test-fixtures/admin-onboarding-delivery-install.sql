-- Disposable CI encrypted delivery outbox, not a sender or a migration.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8' THEN RAISE EXCEPTION 'Disposable delivery installation only'; END IF;
END $guard$;
CREATE ROLE fleet_master_delivery_enqueue_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE TABLE fmr_onboarding.invitation_delivery (
 organization_id bigint NOT NULL,
 invitation_id uuid NOT NULL,
 key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9_-]{1,64}$'),
 nonce text NOT NULL CHECK(nonce ~ '^[0-9a-f]{24}$'),
 auth_tag text NOT NULL CHECK(auth_tag ~ '^[0-9a-f]{32}$'),
 ciphertext text NOT NULL CHECK(ciphertext ~ '^([0-9a-f]{2})+$' AND length(ciphertext) BETWEEN 2 AND 2048),
 queued_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,invitation_id),
 UNIQUE(key_id,nonce),
 FOREIGN KEY(organization_id,invitation_id) REFERENCES fmr_onboarding.invitations(organization_id,invitation_id)
);
ALTER TABLE fmr_onboarding.invitation_delivery OWNER TO fleet_master_ci;
REVOKE ALL ON fmr_onboarding.invitation_delivery FROM PUBLIC;
CREATE FUNCTION fmr_onboarding.enqueue_invitation(p_sid uuid,p_user integer,p_org bigint,p_invite uuid,p_key text,p_nonce text,p_tag text,p_ciphertext text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $enqueue$
DECLARE a record; n integer;
BEGIN
 IF session_user<>'fleet_master_invitation_executor' OR current_user<>'fleet_master_delivery_enqueue_owner' THEN
  RAISE EXCEPTION 'Invitation delivery unavailable' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Read committed required' USING ERRCODE='25000'; END IF;
 IF p_sid IS NULL OR p_user IS NULL OR p_user<=0 OR p_org IS NULL OR p_org<=0 OR p_invite IS NULL
 OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{1,64}$' OR p_nonce IS NULL OR p_nonce !~ '^[0-9a-f]{24}$'
 OR p_tag IS NULL OR p_tag !~ '^[0-9a-f]{32}$' OR p_ciphertext IS NULL OR length(p_ciphertext) NOT BETWEEN 2 AND 2048
 OR p_ciphertext !~ '^([0-9a-f]{2})+$' THEN RETURN false; END IF;
 SELECT m.membership_id INTO a
 FROM public.user_sessions s
 JOIN public.organization_memberships m ON (m.organization_id,m.membership_id,m.user_id)=(s.organization_id,s.membership_id,s.user_id)
 JOIN public.users u ON u.id=m.user_id JOIN public.organizations o ON o.organization_id=m.organization_id
 JOIN fmr_onboarding.invitations i ON (i.organization_id,i.actor_membership_id)=(m.organization_id,m.membership_id)
 WHERE s.id=p_sid AND s.user_id=p_user AND s.organization_id=p_org AND s.credential_kind='legacy_jwt'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_activity_at>clock_timestamp()-interval '10 minutes'
 AND m.status='approved' AND m.role='admin' AND m.employee_id IS NOT NULL AND u.status='approved' AND o.status='active'
 AND i.invitation_id=p_invite AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>clock_timestamp()
 -- Only the issuing transaction can enqueue. No late credential replacement.
 AND i.issued_tx=pg_current_xact_id()
 FOR SHARE OF s,m,u,o;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO fmr_onboarding.invitation_delivery(organization_id,invitation_id,key_id,nonce,auth_tag,ciphertext,queued_at)
 VALUES(p_org,p_invite,p_key,p_nonce,p_tag,p_ciphertext,clock_timestamp()) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN false; END IF;
 PERFORM 1 FROM public.user_sessions WHERE id=p_sid AND user_id=p_user AND organization_id=p_org AND membership_id=a.membership_id
 AND credential_kind='legacy_jwt' AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_activity_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'Delivery authority expired' USING ERRCODE='FM001'; END IF;
 RETURN true;
END $enqueue$;
REVOKE ALL ON FUNCTION fmr_onboarding.enqueue_invitation(uuid,integer,bigint,uuid,text,text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fleet_master_delivery_enqueue_owner;
GRANT USAGE,CREATE ON SCHEMA fmr_onboarding TO fleet_master_delivery_enqueue_owner;
GRANT SELECT(id,status),UPDATE(firstname) ON public.users TO fleet_master_delivery_enqueue_owner;
GRANT SELECT(organization_id,status),UPDATE(display_name) ON public.organizations TO fleet_master_delivery_enqueue_owner;
GRANT SELECT(organization_id,membership_id,user_id,status,role,employee_id),UPDATE(updated_at) ON public.organization_memberships TO fleet_master_delivery_enqueue_owner;
GRANT SELECT(id,user_id,organization_id,membership_id,credential_kind,revoked_at,expires_at,last_activity_at),UPDATE(last_activity_at) ON public.user_sessions TO fleet_master_delivery_enqueue_owner;
GRANT SELECT(organization_id,actor_membership_id,invitation_id,revoked_at,accepted_at,expires_at,issued_tx) ON fmr_onboarding.invitations TO fleet_master_delivery_enqueue_owner;
GRANT INSERT ON fmr_onboarding.invitation_delivery TO fleet_master_delivery_enqueue_owner;
ALTER FUNCTION fmr_onboarding.enqueue_invitation(uuid,integer,bigint,uuid,text,text,text,text) OWNER TO fleet_master_delivery_enqueue_owner;
ALTER FUNCTION fmr_onboarding.enqueue_invitation(uuid,integer,bigint,uuid,text,text,text,text) SECURITY DEFINER;
REVOKE CREATE ON SCHEMA fmr_onboarding FROM fleet_master_delivery_enqueue_owner;
GRANT EXECUTE ON FUNCTION fmr_onboarding.enqueue_invitation(uuid,integer,bigint,uuid,text,text,text,text) TO fleet_master_invitation_executor;
COMMIT;
