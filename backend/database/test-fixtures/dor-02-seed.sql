-- Synthetic baseline rows. No acquisition interface; trusted bootstrap inserts only.
BEGIN;
INSERT INTO dor.ownership_operation
 SELECT 'test',n,'10000000-0000-4000-8000-000000000001','synthetic-increment',7,8,1,1,'admin',1,repeat('a',64),1,13,
 '20000000-0000-4000-8000-000000000001',('30000000-0000-4000-8000-00000000000'||n)::uuid FROM generate_series(1,2)n;
INSERT INTO dor.ownership_event(environment,organization_id,operation_id,transition_version,event_id,owner_epoch,event_digest,new_state,service_identity,authority_version,reason,schema_version)
 SELECT environment,organization_id,operation_id,1,created_event_id,1,repeat('b',64),'reserved','40000000-0000-4000-8000-000000000001',1,'fixture-reserve',1 FROM dor.ownership_operation;
INSERT INTO dor.ownership_attempt
 SELECT environment,organization_id,operation_id,('50000000-0000-4000-8000-00000000000'||organization_id)::uuid,1,
 '40000000-0000-4000-8000-000000000001','lookup','20000000-0000-4000-8000-000000000001',
 '60000000-0000-4000-8000-000000000001',13,'70000000-0000-4000-8000-000000000001','reserved' FROM dor.ownership_operation;
INSERT INTO dor.ownership_head
 SELECT o.environment,o.organization_id,o.operation_id,a.owner_instance,1,1,'80000000-0000-4000-8000-000000000001',a.attempt_id,'reserved',o.created_event_id
 FROM dor.ownership_operation o JOIN dor.ownership_attempt a USING(environment,organization_id,operation_id);
INSERT INTO dor.session_obligation(environment,organization_id,operation_id,attempt_id,reservation_id,state)
 SELECT environment,organization_id,operation_id,attempt_id,('90000000-0000-4000-8000-00000000000'||organization_id)::uuid,'unbound' FROM dor.ownership_attempt;
UPDATE dor.session_obligation SET state='bound',cluster_lineage='a0000000-0000-4000-8000-000000000001',
 endpoint_id='60000000-0000-4000-8000-000000000001',server_epoch='2026-01-01T00:00:00Z',database_oid=123,
 database_name='fixture-a',login_name='fixture-a',backend_type='client backend',backend_pid=101,
 backend_start='2026-01-01T00:00:01.123456Z',pool_id='b0000000-0000-4000-8000-000000000001',
 lease_id='c0000000-0000-4000-8000-000000000001',checkout_id='d0000000-0000-4000-8000-000000000001',tag='fixture-a' WHERE organization_id=1;
INSERT INTO dor.outcome_obligation SELECT environment,organization_id,operation_id,'unknown',NULL,NULL FROM dor.ownership_operation;
INSERT INTO dor.capacity_obligation SELECT environment,organization_id,operation_id,attempt_id,reservation_id,'retained',1,NULL FROM dor.session_obligation;
INSERT INTO dor.publication_receipt SELECT environment,organization_id,operation_id,transition_version,event_id,owner_epoch,
 'e0000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000001','pending' FROM dor.ownership_event;
INSERT INTO dor.registry_scope_budget VALUES ('test','global',0,4,2),('test','tenant',1,2,1),('test','tenant',2,2,1);
COMMIT;
