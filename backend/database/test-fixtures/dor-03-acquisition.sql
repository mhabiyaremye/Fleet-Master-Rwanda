-- DOR-03 synthetic registry only; no business execution interface.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'fmr_dor_test' OR current_user<>'postgres' OR current_setting('server_version_num')::int/10000<>16 THEN RAISE EXCEPTION 'DOR03 fixture denied'; END IF;
END $$;
-- New fixture limits for this independent gate; DOR-02 unchanged.
UPDATE dor.registry_scope_budget SET capacity_limit=CASE WHEN scope='global' THEN 5 WHEN organization_id=1 THEN 3 ELSE 4 END;
SET LOCAL ROLE fmr_dor_owner;
CREATE FUNCTION dor.acquire_fixture(p_org text,p_operation text,p_event text,p_attempt text,p_reservation text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_org bigint; v_op uuid; v_event uuid; v_attempt uuid; v_res uuid; v_owner uuid; v_scope bigint;
 v_global bigint; v_global_limit bigint; v_tenant bigint; v_tenant_limit bigint; v_generation bigint;
 v_event_digest text;
BEGIN
 IF current_database()<>'fmr_dor_test' OR num_nulls(p_org,p_operation,p_event,p_attempt,p_reservation,p_digest)<>0 THEN RAISE EXCEPTION 'fixture input denied' USING ERRCODE='22023'; END IF;
 v_org:=dor.parse_counter(p_org); v_op:=dor.parse_uuid(p_operation); v_event:=dor.parse_uuid(p_event);
 v_attempt:=dor.parse_uuid(p_attempt); v_res:=dor.parse_uuid(p_reservation);
 IF p_digest !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'fixture digest denied' USING ERRCODE='22023'; END IF;
 CASE session_user
  WHEN 'fmr_dor_writer_a1' THEN v_scope:=1; v_owner:='41000000-0000-4000-8000-000000000001';
  WHEN 'fmr_dor_writer_a2' THEN v_scope:=1; v_owner:='41000000-0000-4000-8000-000000000002';
  WHEN 'fmr_dor_writer_b1' THEN v_scope:=2; v_owner:='41000000-0000-4000-8000-000000000003';
  ELSE RAISE EXCEPTION 'fixture caller denied' USING ERRCODE='42501';
 END CASE;
 IF v_org<>v_scope THEN RAISE EXCEPTION 'fixture scope denied' USING ERRCODE='42501'; END IF; -- DOR03_SCOPE
 v_generation:=CASE WHEN v_org=1 THEN 13 ELSE 100 END;
 -- Single primary, global -> tenant lock order; no lease expiry or takeover.
 SELECT reserved,capacity_limit INTO STRICT v_global,v_global_limit FROM dor.registry_scope_budget
  WHERE environment='test' AND scope='global' AND organization_id=0 FOR UPDATE;
 SELECT reserved,capacity_limit INTO STRICT v_tenant,v_tenant_limit FROM dor.registry_scope_budget
  WHERE environment='test' AND scope='tenant' AND organization_id=v_org FOR UPDATE;
 IF EXISTS(SELECT 1 FROM dor.ownership_operation WHERE environment='test' AND organization_id=v_org AND operation_id=v_op) THEN RETURN false; END IF; -- DOR03_DUPLICATE
 IF v_global>=v_global_limit OR v_tenant>=v_tenant_limit THEN RETURN false; END IF;
 UPDATE dor.registry_scope_budget SET reserved=reserved+1 WHERE environment='test' AND scope='global' AND organization_id=0;
 UPDATE dor.registry_scope_budget SET reserved=reserved+1 WHERE environment='test' AND scope='tenant' AND organization_id=v_org; -- DOR03_CHARGE
 INSERT INTO dor.ownership_operation VALUES('test',v_org,v_op,'synthetic-increment',7,8,1,1,'admin',1,p_digest,1,v_generation,
 '20000000-0000-4000-8000-000000000001',v_event);
 -- Synthetic equality digest, not authenticated audit or witness evidence.
 v_event_digest:=encode(sha256(convert_to(jsonb_build_array('dor03-fixture-v1',v_org::text,v_op::text,v_event::text,v_attempt::text,v_res::text,v_owner::text,p_digest)::text,'UTF8')),'hex');
 INSERT INTO dor.ownership_event(environment,organization_id,operation_id,transition_version,event_id,owner_epoch,event_digest,new_state,service_identity,authority_version,reason,schema_version)
 VALUES('test',v_org,v_op,1,v_event,1,v_event_digest,'reserved',v_owner,1,'fixture-reserve',1);
 INSERT INTO dor.ownership_attempt VALUES('test',v_org,v_op,v_attempt,1,v_owner,'apply-intent','20000000-0000-4000-8000-000000000001',
 '60000000-0000-4000-8000-000000000001',v_generation,'70000000-0000-4000-8000-000000000001','reserved');
 INSERT INTO dor.ownership_head VALUES('test',v_org,v_op,v_owner,1,1,'80000000-0000-4000-8000-000000000001',v_attempt,'reserved',v_event);
 INSERT INTO dor.session_obligation(environment,organization_id,operation_id,attempt_id,reservation_id,state)
 VALUES('test',v_org,v_op,v_attempt,v_res,'unbound');
 INSERT INTO dor.outcome_obligation VALUES('test',v_org,v_op,'no-outcome-yet',NULL,NULL);
 INSERT INTO dor.capacity_obligation VALUES('test',v_org,v_op,v_attempt,v_res,'retained',1,NULL);
 INSERT INTO dor.publication_receipt VALUES('test',v_org,v_op,1,v_event,1,'e0000000-0000-4000-8000-000000000001',
 '80000000-0000-4000-8000-000000000001',v_event,'pending');
 RETURN true;
END $$;
CREATE FUNCTION dor.observe_fixture(p_org text,p_operation text,p_event text,p_attempt text,p_reservation text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_org bigint; v_op uuid; v_event uuid; v_attempt uuid; v_res uuid; v_scope bigint; v_owner uuid;
BEGIN
 IF current_database()<>'fmr_dor_test' OR num_nulls(p_org,p_operation,p_event,p_attempt,p_reservation,p_digest)<>0 THEN RAISE EXCEPTION 'fixture input denied' USING ERRCODE='22023'; END IF;
 v_org:=dor.parse_counter(p_org); v_op:=dor.parse_uuid(p_operation); v_event:=dor.parse_uuid(p_event);
 v_attempt:=dor.parse_uuid(p_attempt); v_res:=dor.parse_uuid(p_reservation);
 IF p_digest !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'fixture digest denied' USING ERRCODE='22023'; END IF;
 CASE session_user
  WHEN 'fmr_dor_writer_a1' THEN v_scope:=1; v_owner:='41000000-0000-4000-8000-000000000001';
  WHEN 'fmr_dor_writer_a2' THEN v_scope:=1; v_owner:='41000000-0000-4000-8000-000000000002';
  WHEN 'fmr_dor_writer_b1' THEN v_scope:=2; v_owner:='41000000-0000-4000-8000-000000000003';
  ELSE RAISE EXCEPTION 'fixture caller denied' USING ERRCODE='42501';
 END CASE;
 IF v_org<>v_scope THEN RAISE EXCEPTION 'fixture scope denied' USING ERRCODE='42501'; END IF;
 RETURN EXISTS(SELECT 1 FROM dor.ownership_operation o
 JOIN dor.ownership_head h USING(environment,organization_id,operation_id)
 JOIN dor.ownership_event e USING(environment,organization_id,operation_id)
 JOIN dor.ownership_attempt a USING(environment,organization_id,operation_id)
 JOIN dor.session_obligation s USING(environment,organization_id,operation_id,attempt_id)
 JOIN dor.capacity_obligation c USING(environment,organization_id,operation_id,attempt_id,reservation_id)
 JOIN dor.outcome_obligation u USING(environment,organization_id,operation_id)
 JOIN dor.publication_receipt w ON w.environment=o.environment AND w.organization_id=o.organization_id AND w.operation_id=o.operation_id AND w.transition_version=e.transition_version AND w.event_id=e.event_id AND w.owner_epoch=e.owner_epoch
 WHERE o.environment='test' AND o.organization_id=v_org AND o.operation_id=v_op
 AND o.request_binding_digest=p_digest -- DOR03_READBACK
 AND o.created_event_id=v_event AND h.last_event_id=v_event AND h.owner_instance=v_owner
 AND e.event_id=v_event AND e.service_identity=v_owner AND e.transition_version=1 AND e.owner_epoch=1
 AND a.attempt_id=v_attempt AND h.current_attempt=v_attempt AND a.owner_instance=v_owner
 AND s.reservation_id=v_res AND s.state='unbound' AND c.state='retained'
 AND u.state='no-outcome-yet' AND w.state='pending' AND h.owner_epoch=1 AND h.transition_version=1
 AND h.state='reserved' AND a.state='reserved' AND a.owner_epoch=1 AND a.action='apply-intent'
 AND c.connection_charge=1 AND c.release_event_id IS NULL AND w.authority_lineage=h.authority_lineage_id);
END $$;
REVOKE ALL ON FUNCTION dor.acquire_fixture(text,text,text,text,text,text),dor.observe_fixture(text,text,text,text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA dor TO fmr_dor_writer_a1,fmr_dor_writer_a2,fmr_dor_writer_b1;
GRANT EXECUTE ON FUNCTION dor.acquire_fixture(text,text,text,text,text,text),dor.observe_fixture(text,text,text,text,text,text) TO fmr_dor_writer_a1,fmr_dor_writer_a2,fmr_dor_writer_b1;
RESET ROLE;
COMMIT;
