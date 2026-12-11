-- DOR-02 disposable CI schema only. Bootstrap invocation in dedicated database.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'fmr_dor_test' OR current_user <> 'postgres' OR current_setting('server_version_num')::int / 10000 <> 16 THEN
  RAISE EXCEPTION 'DOR fixture identity denied';
 END IF;
END $$;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA dor AUTHORIZATION fmr_dor_owner;
SET LOCAL ROLE fmr_dor_owner;
REVOKE ALL ON SCHEMA dor FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA dor REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE DOMAIN dor.positive_counter AS bigint CHECK (VALUE > 0);
-- Pure input-shape helpers; not an ownership or mutation interface.
CREATE FUNCTION dor.parse_counter(v text) RETURNS bigint LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
BEGIN
 IF v !~ '^[1-9][0-9]{0,18}$' OR (length(v)=19 AND v COLLATE "C" > '9223372036854775807' COLLATE "C") THEN
  RAISE EXCEPTION 'invalid canonical counter' USING ERRCODE='22023';
 END IF;
 RETURN v::bigint;
END $$;
CREATE FUNCTION dor.parse_uuid(v text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
BEGIN
 IF v !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'invalid canonical uuid' USING ERRCODE='22023';
 END IF;
 RETURN v::uuid;
END $$;
CREATE TABLE dor.ownership_operation (
 environment text NOT NULL CHECK(environment='test'), organization_id dor.positive_counter NOT NULL,
 operation_id uuid NOT NULL, operation_kind text NOT NULL CHECK(operation_kind='synthetic-increment'),
 actor_user_id dor.positive_counter NOT NULL, membership_id dor.positive_counter NOT NULL,
 membership_version dor.positive_counter NOT NULL, session_version dor.positive_counter NOT NULL,
 actor_role text NOT NULL CHECK(actor_role='admin'), canonicalization_version dor.positive_counter NOT NULL,
 request_binding_digest text NOT NULL CHECK(request_binding_digest ~ '^[0-9a-f]{64}$'),
 digest_key_version dor.positive_counter NOT NULL, initial_generation dor.positive_counter NOT NULL,
 locator_lineage uuid NOT NULL, created_event_id uuid NOT NULL,
 CONSTRAINT dor_operation_pk PRIMARY KEY(environment,organization_id,operation_id)
);
CREATE FUNCTION dor.immutable_row() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'DOR immutable row' USING ERRCODE='23514', CONSTRAINT='dor_immutable_row'; END $$;
CREATE TRIGGER dor_operation_immutable BEFORE UPDATE OR DELETE ON dor.ownership_operation
 FOR EACH ROW EXECUTE FUNCTION dor.immutable_row();
CREATE TABLE dor.ownership_event (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 transition_version dor.positive_counter NOT NULL, event_id uuid NOT NULL UNIQUE,
 owner_epoch dor.positive_counter NOT NULL, predecessor_digest text,
 event_digest text NOT NULL CHECK(event_digest ~ '^[0-9a-f]{64}$'),
 prior_state text, new_state text NOT NULL CHECK(new_state IN ('reserved','quarantined','settled')),
 service_identity uuid NOT NULL, authority_version dor.positive_counter NOT NULL,
 reason text NOT NULL CHECK(reason IN ('fixture-reserve','fixture-observation')),
 evidence_id uuid, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 schema_version dor.positive_counter NOT NULL,
 CONSTRAINT dor_event_pk PRIMARY KEY(environment,organization_id,operation_id,transition_version),
 CONSTRAINT dor_event_identity UNIQUE(environment,organization_id,operation_id,event_id),
 CONSTRAINT dor_event_head_binding UNIQUE(environment,organization_id,operation_id,transition_version,event_id,owner_epoch),
 CONSTRAINT dor_event_operation_fk FOREIGN KEY(environment,organization_id,operation_id)
  REFERENCES dor.ownership_operation(environment,organization_id,operation_id),
 CONSTRAINT dor_event_predecessor CHECK(
  (transition_version=1 AND predecessor_digest IS NULL AND prior_state IS NULL)
  OR (transition_version>1 AND predecessor_digest IS NOT NULL AND predecessor_digest ~ '^[0-9a-f]{64}$'
      AND prior_state IS NOT NULL AND prior_state IN ('reserved','quarantined','settled')))
);
CREATE TRIGGER dor_event_immutable BEFORE UPDATE OR DELETE ON dor.ownership_event
 FOR EACH ROW EXECUTE FUNCTION dor.immutable_row();
ALTER TABLE dor.ownership_operation ADD CONSTRAINT dor_created_event_fk
 FOREIGN KEY(environment,organization_id,operation_id,created_event_id)
 REFERENCES dor.ownership_event(environment,organization_id,operation_id,event_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE dor.ownership_attempt (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 attempt_id uuid NOT NULL, owner_epoch dor.positive_counter NOT NULL, owner_instance uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('apply-intent','lookup')),
 locator_id uuid NOT NULL, endpoint_id uuid NOT NULL, credential_generation dor.positive_counter NOT NULL,
 reference_id uuid NOT NULL, state text NOT NULL CHECK(state IN ('reserved','bound','settled','abandoned')),
 PRIMARY KEY(environment,organization_id,operation_id,attempt_id),
 CONSTRAINT dor_attempt_operation_fk FOREIGN KEY(environment,organization_id,operation_id)
 REFERENCES dor.ownership_operation(environment,organization_id,operation_id)
);
CREATE UNIQUE INDEX dor_one_active_attempt ON dor.ownership_attempt(environment,organization_id,operation_id)
 WHERE state IN ('reserved','bound');
CREATE TABLE dor.ownership_head (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 owner_instance uuid NOT NULL, owner_epoch dor.positive_counter NOT NULL,
 transition_version dor.positive_counter NOT NULL, authority_lineage_id uuid NOT NULL,
 current_attempt uuid, state text NOT NULL CHECK(state IN ('reserved','quarantined','settled')),
 last_event_id uuid NOT NULL,
 PRIMARY KEY(environment,organization_id,operation_id),
 FOREIGN KEY(environment,organization_id,operation_id) REFERENCES dor.ownership_operation(environment,organization_id,operation_id),
 CONSTRAINT dor_head_event_fk FOREIGN KEY(environment,organization_id,operation_id,transition_version,last_event_id,owner_epoch)
 REFERENCES dor.ownership_event(environment,organization_id,operation_id,transition_version,event_id,owner_epoch),
 CONSTRAINT dor_head_attempt_fk FOREIGN KEY(environment,organization_id,operation_id,current_attempt)
 REFERENCES dor.ownership_attempt(environment,organization_id,operation_id,attempt_id)
);
CREATE TABLE dor.session_obligation (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 attempt_id uuid NOT NULL, reservation_id uuid NOT NULL,
 cluster_lineage uuid, endpoint_id uuid, server_epoch timestamptz, database_oid bigint, database_name text,
 login_name text, backend_type text, backend_pid integer, backend_start timestamptz,
 pool_id uuid, lease_id uuid, checkout_id uuid, tag text,
 state text NOT NULL CHECK(state IN ('unbound','bound','closure-certified')),
 PRIMARY KEY(environment,organization_id,operation_id,attempt_id,reservation_id),
 FOREIGN KEY(environment,organization_id,operation_id,attempt_id)
 REFERENCES dor.ownership_attempt(environment,organization_id,operation_id,attempt_id),
 CONSTRAINT dor_session_shape CHECK(
 (state='unbound' AND num_nonnulls(cluster_lineage,endpoint_id,server_epoch,database_oid,database_name,login_name,
 backend_type,backend_pid,backend_start,pool_id,lease_id,checkout_id,tag)=0)
 OR (state IN ('bound','closure-certified') AND
 num_nonnulls(cluster_lineage,endpoint_id,server_epoch,database_oid,database_name,login_name,
 backend_type,backend_pid,backend_start,pool_id,lease_id,checkout_id,tag)=13
 AND isfinite(server_epoch) AND isfinite(backend_start) AND backend_start>=server_epoch
 AND database_oid BETWEEN 1 AND 4294967295 AND backend_pid>0 AND backend_type='client backend'
 AND length(database_name) BETWEEN 1 AND 63 AND length(login_name) BETWEEN 1 AND 63 AND length(tag) BETWEEN 1 AND 128))
);
CREATE UNIQUE INDEX dor_live_physical_identity ON dor.session_obligation(cluster_lineage,server_epoch,backend_pid,backend_start)
 WHERE state='bound';
CREATE TABLE dor.outcome_obligation (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('no-outcome-yet','unknown','confirmed')),
 result_reference uuid, evidence_event_id uuid,
 PRIMARY KEY(environment,organization_id,operation_id),
 FOREIGN KEY(environment,organization_id,operation_id) REFERENCES dor.ownership_operation(environment,organization_id,operation_id),
 FOREIGN KEY(environment,organization_id,operation_id,evidence_event_id)
 REFERENCES dor.ownership_event(environment,organization_id,operation_id,event_id),
 CONSTRAINT dor_outcome_shape CHECK((state='confirmed' AND result_reference IS NOT NULL AND evidence_event_id IS NOT NULL)
 OR (state<>'confirmed' AND result_reference IS NULL))
);
CREATE TABLE dor.capacity_obligation (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 attempt_id uuid NOT NULL, reservation_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('retained','release-certified')),
 connection_charge integer NOT NULL CHECK(connection_charge=1), release_event_id uuid,
 PRIMARY KEY(environment,organization_id,operation_id,attempt_id,reservation_id),
 FOREIGN KEY(environment,organization_id,operation_id,attempt_id,reservation_id)
 REFERENCES dor.session_obligation(environment,organization_id,operation_id,attempt_id,reservation_id),
 FOREIGN KEY(environment,organization_id,operation_id,release_event_id)
 REFERENCES dor.ownership_event(environment,organization_id,operation_id,event_id),
 CONSTRAINT dor_capacity_shape CHECK((state='retained' AND release_event_id IS NULL)
 OR (state='release-certified' AND release_event_id IS NOT NULL))
);
CREATE TABLE dor.publication_receipt (
 environment text NOT NULL, organization_id dor.positive_counter NOT NULL, operation_id uuid NOT NULL,
 transition_version dor.positive_counter NOT NULL, event_id uuid NOT NULL, owner_epoch dor.positive_counter NOT NULL,
 witness_identity uuid NOT NULL, authority_lineage uuid NOT NULL,
 evidence_reference uuid NOT NULL, state text NOT NULL CHECK(state IN ('pending','verified')),
 PRIMARY KEY(environment,organization_id,operation_id,transition_version),
 FOREIGN KEY(environment,organization_id,operation_id,transition_version,event_id,owner_epoch)
 REFERENCES dor.ownership_event(environment,organization_id,operation_id,transition_version,event_id,owner_epoch)
);
CREATE TABLE dor.registry_scope_budget (
 environment text NOT NULL CHECK(environment='test'), scope text NOT NULL CHECK(scope IN ('global','tenant')),
 organization_id bigint NOT NULL, capacity_limit dor.positive_counter NOT NULL, reserved bigint NOT NULL,
 PRIMARY KEY(environment,scope,organization_id),
 CONSTRAINT dor_budget_shape CHECK((scope='global' AND organization_id=0 OR scope='tenant' AND organization_id>0)
 AND reserved>=0 AND reserved<=capacity_limit)
);
-- Static fixture-only scoped read interfaces, not an authentication/authority service.
CREATE VIEW dor.scope_a WITH (security_barrier=true) AS
 SELECT organization_id,operation_id,operation_kind FROM dor.ownership_operation WHERE environment='test' AND organization_id=1;
CREATE VIEW dor.scope_b WITH (security_barrier=true) AS
 SELECT organization_id,operation_id,operation_kind FROM dor.ownership_operation WHERE environment='test' AND organization_id=2;
GRANT USAGE ON SCHEMA dor TO fmr_dor_reader_a,fmr_dor_reader_b;
GRANT SELECT ON dor.scope_a TO fmr_dor_reader_a;
GRANT SELECT ON dor.scope_b TO fmr_dor_reader_b;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dor FROM PUBLIC;
RESET ROLE;
COMMIT;
