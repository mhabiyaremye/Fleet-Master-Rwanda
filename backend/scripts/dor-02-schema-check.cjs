"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{spawnSync}=require("node:child_process"),fs=require("node:fs"),path=require("node:path");
assert.equal(process.env.CI,"true");assert.equal(process.env.GITHUB_ACTIONS,"true");assert.match(process.env.DOR_CONTAINER_ID??"",/^[a-f0-9]{64}$/);
for(const k of Object.keys(process.env))assert.ok(["PATH","CI","GITHUB_ACTIONS","DOR_CONTAINER_ID","DOR_MUTATION","NODE_TEST_CONTEXT","NODE_TEST_WORKER_ID"].includes(k),"unexpected DOR environment");
for(const p of ["../../.env","../.env"]) {try{fs.lstatSync(path.resolve(__dirname,p));assert.fail("environment file present");}catch(e){if(e.code!=="ENOENT")throw e;}}
const id=process.env.DOR_CONTAINER_ID,mutation=process.env.DOR_MUTATION??"";
const drops={TENANT:"ALTER TABLE dor.ownership_attempt DROP CONSTRAINT dor_attempt_operation_fk",ACTIVE:"DROP INDEX dor.dor_one_active_attempt",IMMUTABLE:"DROP TRIGGER dor_operation_immutable ON dor.ownership_operation",PHYSICAL:"DROP INDEX dor.dor_live_physical_identity",SHAPE:"ALTER TABLE dor.session_obligation DROP CONSTRAINT dor_session_shape"};
assert.ok(!mutation||Object.hasOwn(drops,mutation));
function psql(sql,role="postgres",db="fmr_dor_test"){
 const args=["exec","-i"];
 if(role!=="postgres")args.push("-e","PGPASSWORD=ci_only_"+role+"_password");
 args.push(id,"psql","-X","-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-U",role,"-d",db);
 if(role!=="postgres")args.push("-h","127.0.0.1");
 const result=spawnSync("docker",args,{input:sql,encoding:"utf8",timeout:10000,maxBuffer:1048576});
 assert.ifError(result.error);assert.equal(result.signal,null);
 return result;
}
function ok(sql,role,db){const r=psql(sql,role,db);assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
function deny(sql,code,constraint,kind,role,db){
 const prefix=kind&&mutation===kind?drops[kind]+";\n":"";
 const r=psql("BEGIN; SET LOCAL statement_timeout='2s'; SET LOCAL lock_timeout='1s';\n"+prefix+sql+"; ROLLBACK;",role,db);
 if(r.status===0)assert.fail("DOR02_"+(kind??"DENIAL")+"_VIOLATION");
 assert.match(r.stderr,new RegExp("ERROR:\\s+"+code+":"));
 if(constraint)assert.ok(r.stderr.includes('"'+constraint+'"')||r.stderr.includes("CONSTRAINT NAME:  "+constraint),r.stderr);
}
const op="'10000000-0000-4000-8000-000000000001'";
test("DOR02 persistent synthetic inventory and peer UUID independence",()=>{
 assert.equal(ok("SELECT organization_id||':'||operation_id FROM dor.ownership_operation ORDER BY organization_id"),"1:"+op.slice(1,-1)+"\n2:"+op.slice(1,-1));
 for(const table of ["ownership_operation","ownership_head","ownership_attempt","session_obligation","outcome_obligation","capacity_obligation","ownership_event","publication_receipt"])assert.equal(ok("SELECT count(*) FROM dor."+table),"2");
 assert.equal(ok("SELECT count(*) FROM dor.registry_scope_budget"),"3");
});
test("DOR02 duplicate operation and missing initial event deny",()=>{
 deny("INSERT INTO dor.ownership_operation SELECT * FROM dor.ownership_operation WHERE organization_id=1","23505","dor_operation_pk");
 deny("UPDATE dor.ownership_operation SET created_event_id='11111111-1111-4111-8111-111111111111' WHERE organization_id=1","23514","dor_immutable_row");
 deny("INSERT INTO dor.ownership_operation SELECT environment,3,operation_id,operation_kind,actor_user_id,membership_id,membership_version,session_version,actor_role,canonicalization_version,request_binding_digest,digest_key_version,initial_generation,locator_lineage,created_event_id FROM dor.ownership_operation WHERE organization_id=1; SET CONSTRAINTS ALL IMMEDIATE","23503","dor_created_event_fk");
});
test("DOR02 composite tenant binding denies",()=>{
 deny("INSERT INTO dor.ownership_attempt SELECT environment,3,operation_id,attempt_id,owner_epoch,owner_instance,action,locator_id,endpoint_id,credential_generation,reference_id,'settled' FROM dor.ownership_attempt WHERE organization_id=1","23503","dor_attempt_operation_fk","TENANT");
});
test("DOR02 second active attempt denies",()=>{
 deny("INSERT INTO dor.ownership_attempt SELECT environment,organization_id,operation_id,'51000000-0000-4000-8000-000000000001',owner_epoch,owner_instance,action,locator_id,endpoint_id,credential_generation,reference_id,'bound' FROM dor.ownership_attempt WHERE organization_id=1","23505","dor_one_active_attempt","ACTIVE");
 assert.equal(ok("BEGIN; INSERT INTO dor.ownership_attempt SELECT environment,organization_id,operation_id,'51000000-0000-4000-8000-000000000001',owner_epoch,owner_instance,action,locator_id,endpoint_id,credential_generation,reference_id,'abandoned' FROM dor.ownership_attempt WHERE organization_id=1; SELECT count(*) FROM dor.ownership_attempt WHERE organization_id=1; ROLLBACK;"),"2");
});
test("DOR02 immutable operation binding denies",()=>{
 deny("UPDATE dor.ownership_operation SET request_binding_digest=repeat('c',64) WHERE organization_id=1","23514","dor_immutable_row","IMMUTABLE");
});
test("DOR02 physical identity collision across tenants denies",()=>{
 deny("UPDATE dor.session_obligation b SET (cluster_lineage,endpoint_id,server_epoch,database_oid,database_name,login_name,backend_type,backend_pid,backend_start,pool_id,lease_id,checkout_id,tag,state)=(a.cluster_lineage,a.endpoint_id,a.server_epoch,a.database_oid,a.database_name,a.login_name,a.backend_type,a.backend_pid,a.backend_start,a.pool_id,a.lease_id,a.checkout_id,a.tag,a.state) FROM dor.session_obligation a WHERE a.organization_id=1 AND b.organization_id=2","23505","dor_live_physical_identity","PHYSICAL");
});
test("DOR02 partially bound session denies",()=>{
 deny("UPDATE dor.session_obligation SET state='bound',backend_pid=102 WHERE organization_id=2","23514","dor_session_shape","SHAPE");
});
test("DOR02 canonical counters and UUIDs",()=>{
 assert.equal(ok("SELECT dor.parse_counter('9007199254740993'),dor.parse_counter('9223372036854775807'),dor.parse_uuid("+op+")"),"9007199254740993|9223372036854775807|"+op.slice(1,-1));
 for(const v of ["0","01","-1","+1","1.0"," 1","9223372036854775808"])deny("SELECT dor.parse_counter('"+v+"')","22023");
 for(const v of ["10000000000040008000000000000001","A0000000-0000-4000-8000-000000000001"])deny("SELECT dor.parse_uuid('"+v+"')","22023");
 deny("UPDATE dor.ownership_head SET owner_epoch=0 WHERE organization_id=1","23514");
 deny("UPDATE dor.ownership_head SET owner_epoch=NULL WHERE organization_id=1","23502");
});
test("DOR02 exact head and child references deny substitutions",()=>{
 deny("UPDATE dor.ownership_head SET current_attempt='50000000-0000-4000-8000-000000000002' WHERE organization_id=1","23503","dor_head_attempt_fk");
 deny("UPDATE dor.ownership_head SET last_event_id='30000000-0000-4000-8000-000000000002' WHERE organization_id=1","23503","dor_head_event_fk");
});
test("DOR02 outcome capacity and budget row shape",()=>{
 deny("UPDATE dor.outcome_obligation SET state='confirmed' WHERE organization_id=1","23514","dor_outcome_shape");
 deny("UPDATE dor.capacity_obligation SET state='release-certified' WHERE organization_id=1","23514","dor_capacity_shape");
 deny("UPDATE dor.registry_scope_budget SET reserved=5 WHERE scope='global'","23514","dor_budget_shape");
 deny("UPDATE dor.registry_scope_budget SET organization_id=0 WHERE scope='tenant' AND organization_id=1","23514","dor_budget_shape");
});
test("DOR02 immutable audit and predecessor shape",()=>{
 deny("DELETE FROM dor.ownership_event WHERE organization_id=1","23514","dor_immutable_row");
 deny("INSERT INTO dor.ownership_event(environment,organization_id,operation_id,transition_version,event_id,owner_epoch,event_digest,new_state,service_identity,authority_version,reason,schema_version) SELECT environment,organization_id,operation_id,2,'31000000-0000-4000-8000-000000000001',1,event_digest,new_state,service_identity,authority_version,reason,schema_version FROM dor.ownership_event WHERE organization_id=1","23514","dor_event_predecessor");
});
test("DOR02 restricted authenticated readers and reciprocal isolation",()=>{
 for(const [s,n,peer] of [["a",1,"b"],["b",2,"a"]]){
 const role="fmr_dor_reader_"+s;
 assert.equal(ok("SELECT current_user,current_database(),session_user=current_user",role),role+"|fmr_dor_test|t");
 assert.equal(ok("SELECT organization_id FROM dor.scope_"+s,role),String(n));
 assert.equal(ok("SELECT count(*) FROM dor.scope_"+s+" WHERE organization_id<>"+n,role),"0");
 for(const q of ["SELECT * FROM dor.scope_"+peer,"SELECT * FROM dor.ownership_operation","UPDATE dor.scope_"+s+" SET operation_kind='synthetic-increment'","INSERT INTO dor.ownership_head DEFAULT VALUES","SELECT dor.parse_counter('1')","CREATE TABLE dor.denied(id int)"])deny(q,"42501",null,null,role);
 const cross=psql("SELECT 1",role,"fmr_dbt_"+s+"_test");assert.notEqual(cross.status,0);assert.match(cross.stderr,/permission denied for database/);
 }
 for(const role of ["fmr_dbt_a","fmr_dbt_b","fmr_dbt_registry_reader","fmr_dbt_registry_writer"]){
 // Effective privileges checked without requiring other fixtures' passwords.
 assert.equal(ok("SELECT has_database_privilege('"+role+"','fmr_dor_test','CONNECT')"),"f");
 }
 assert.equal(ok("SELECT count(*) FROM pg_roles WHERE rolname IN ('fmr_dor_reader_a','fmr_dor_reader_b','fmr_dor_owner') AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)"),"0");
 assert.equal(ok("SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname IN ('fmr_dor_reader_a','fmr_dor_reader_b')"),"0");
});
