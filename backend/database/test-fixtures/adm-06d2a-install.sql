-- ADM-06D.2A: disposable transactional security generations and proof invalidation.
-- Install AFTER ADM-06D.1. No changes to existing runtime grants or live migrations.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'fleet_master_assignment_test' OR session_user<>'postgres'
 OR current_setting('server_encoding')<>'UTF8'
 OR to_regclass('fmr_mfa.step_up') IS NULL THEN
  RAISE EXCEPTION 'Disposable MFA fixture only';
 END IF;
END $guard$;
CREATE TABLE fmr_mfa.security_generation (
 scope text NOT NULL CHECK(scope IN ('account','membership','organization','credential')),
 subject_id bigint NOT NULL CHECK(subject_id>0),
 generation bigint NOT NULL CHECK(generation>0),
 PRIMARY KEY(scope,subject_id)
);
ALTER TABLE fmr_mfa.security_generation OWNER TO fleet_master_mfa_owner;
REVOKE ALL ON fmr_mfa.security_generation FROM PUBLIC;
GRANT SELECT ON fmr_mfa.security_generation TO fleet_master_mfa_probe;
CREATE INDEX step_up_account_invalidation_idx ON fmr_mfa.step_up(user_id);
CREATE INDEX step_up_member_invalidation_idx ON fmr_mfa.step_up(membership_id);
CREATE INDEX step_up_org_invalidation_idx ON fmr_mfa.step_up(organization_id);
-- Private helper. Tombstones persist for the lifetime of this disposable DB;
-- recreation of an identifier cannot reset its generation. Overflow fails closed.
CREATE FUNCTION fmr_mfa.invalidate_generation(p_scope text,p_subject bigint)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF p_scope IS NULL OR p_scope NOT IN ('account','membership','organization','credential')
 OR p_subject IS NULL OR p_subject<=0 THEN RAISE EXCEPTION 'Invalid security generation subject'; END IF;
 INSERT INTO fmr_mfa.security_generation AS g(scope,subject_id,generation)
 VALUES(p_scope,p_subject,1)
 ON CONFLICT(scope,subject_id) DO UPDATE SET generation=g.generation+1;
 IF p_scope IN ('account','credential') THEN
  DELETE FROM fmr_mfa.step_up WHERE user_id=p_subject;
 ELSIF p_scope='membership' THEN
  DELETE FROM fmr_mfa.step_up WHERE membership_id=p_subject;
 ELSE
  DELETE FROM fmr_mfa.step_up WHERE organization_id=p_subject;
 END IF;
END $fn$;
ALTER FUNCTION fmr_mfa.invalidate_generation(text,bigint) OWNER TO fleet_master_mfa_owner;
-- Each attached trigger uses explicit authority fields only; display/profile
-- edits and monotonic assertion-counter increments do not invalidate proofs.
-- Runs inside the source transaction, while its authoritative row lock is held.
CREATE FUNCTION fmr_mfa.on_authority_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE prior_id bigint; next_id bigint; k text;
BEGIN
 IF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='users' THEN
  k:='account';
  IF TG_OP<>'INSERT' THEN prior_id:=OLD.id; END IF;
  IF TG_OP<>'DELETE' THEN next_id:=NEW.id; END IF;
  IF TG_OP='UPDATE' THEN
   IF ROW(OLD.id,OLD.email,OLD.password,OLD.status,OLD.role) IS NOT DISTINCT FROM
      ROW(NEW.id,NEW.email,NEW.password,NEW.status,NEW.role) THEN RETURN NEW; END IF;
  END IF;
 ELSIF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='organization_memberships' THEN
  k:='membership';
  IF TG_OP<>'INSERT' THEN prior_id:=OLD.membership_id; END IF;
  IF TG_OP<>'DELETE' THEN next_id:=NEW.membership_id; END IF;
  IF TG_OP='UPDATE' THEN
   IF ROW(OLD.membership_id,OLD.user_id,OLD.organization_id,OLD.role,OLD.status,OLD.employee_id) IS NOT DISTINCT FROM
      ROW(NEW.membership_id,NEW.user_id,NEW.organization_id,NEW.role,NEW.status,NEW.employee_id) THEN RETURN NEW; END IF;
  END IF;
 ELSIF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='organizations' THEN
  k:='organization';
  IF TG_OP<>'INSERT' THEN prior_id:=OLD.organization_id; END IF;
  IF TG_OP<>'DELETE' THEN next_id:=NEW.organization_id; END IF;
  IF TG_OP='UPDATE' THEN
   IF ROW(OLD.organization_id,OLD.status) IS NOT DISTINCT FROM ROW(NEW.organization_id,NEW.status) THEN RETURN NEW; END IF;
  END IF;
 ELSIF TG_TABLE_SCHEMA='fmr_mfa' AND TG_TABLE_NAME='credential' THEN
  k:='credential';
  IF TG_OP<>'INSERT' THEN prior_id:=OLD.user_id; END IF;
  IF TG_OP<>'DELETE' THEN next_id:=NEW.user_id; END IF;
  IF TG_OP='UPDATE' THEN
   IF ROW(OLD.user_id,OLD.credential_id,OLD.public_key,OLD.disabled) IS NOT DISTINCT FROM
      ROW(NEW.user_id,NEW.credential_id,NEW.public_key,NEW.disabled)
      AND NEW.sign_count>=OLD.sign_count THEN RETURN NEW; END IF;
  END IF;
 ELSE
  RAISE EXCEPTION 'Unexpected security authority relation';
 END IF;
 -- Delete+recreate and disable+restore are separate invalidations, even when
 -- the final visible authority fields are identical to their earlier values.
 IF prior_id IS NOT NULL THEN PERFORM fmr_mfa.invalidate_generation(k,prior_id); END IF;
 IF next_id IS NOT NULL AND next_id IS DISTINCT FROM prior_id THEN
  PERFORM fmr_mfa.invalidate_generation(k,next_id);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $fn$;
ALTER FUNCTION fmr_mfa.on_authority_change() OWNER TO fleet_master_mfa_owner;
CREATE TRIGGER mfa_account_generation AFTER INSERT OR UPDATE OR DELETE ON public.users
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.on_authority_change();
CREATE TRIGGER mfa_membership_generation AFTER INSERT OR UPDATE OR DELETE ON public.organization_memberships
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.on_authority_change();
CREATE TRIGGER mfa_org_generation AFTER INSERT OR UPDATE OR DELETE ON public.organizations
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.on_authority_change();
CREATE TRIGGER mfa_credential_generation AFTER INSERT OR UPDATE OR DELETE ON fmr_mfa.credential
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.on_authority_change();
-- Existing session row locks serialize D.1 confirmation and sensitive execution.
-- Ordinary activity updates do not discard an otherwise valid proof.
CREATE FUNCTION fmr_mfa.on_session_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'user_sessions' OR TG_OP<>'UPDATE'
 THEN RAISE EXCEPTION 'Unexpected session relation'; END IF;
 IF ROW(OLD.id,OLD.user_id,OLD.organization_id,OLD.membership_id,OLD.credential_kind,
 OLD.token_digest,OLD.session_version,OLD.created_at,OLD.expires_at,OLD.revoked_at)
 IS DISTINCT FROM ROW(NEW.id,NEW.user_id,NEW.organization_id,NEW.membership_id,NEW.credential_kind,
 NEW.token_digest,NEW.session_version,NEW.created_at,NEW.expires_at,NEW.revoked_at) THEN
  DELETE FROM fmr_mfa.step_up WHERE sid=OLD.id OR sid=NEW.id;
 END IF;
 RETURN NEW;
END $fn$;
ALTER FUNCTION fmr_mfa.on_session_change() OWNER TO fleet_master_mfa_owner;
CREATE TRIGGER mfa_session_invalidation AFTER UPDATE ON public.user_sessions
 FOR EACH ROW EXECUTE FUNCTION fmr_mfa.on_session_change();
REVOKE ALL ON FUNCTION fmr_mfa.invalidate_generation(text,bigint),
 fmr_mfa.on_authority_change(),fmr_mfa.on_session_change() FROM PUBLIC;
-- No EXECUTE grant on these functions to any login. No generation write grant.
COMMIT;
