"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {Client}=require("pg");
const {tenantConfig,generation}=require("./dbt-g2-03d2-support.cjs");
const {replacement,use}=require("./dbt-g3-01a-replacement-support.cjs");
const delay=require("node:timers/promises").setTimeout;
const denied=e=>e.code==="42501";
const op1="30000000-0000-4000-8000-000000000001";
const op2="30000000-0000-4000-8000-000000000002";
const op3="30000000-0000-4000-8000-000000000003";
const actor=(org,op,delta=2,member="7",user=3,version="1")=>[org,op,member,user,version,delta];
async function scope(c,org,member="7"){
 await c.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id',$2,true)",[org,member]);
}
async function begin(c,org,member="7"){
 await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
 await scope(c,org,member);
}
async function call(c,kind,args){
 const sql=kind==="apply"?"SELECT dbt_b09.apply_operation($1::bigint,$2::uuid,$3::bigint,$4::integer,$5::bigint,$6::integer)::text AS result":"SELECT dbt_b09.lookup_operation($1::bigint,$2::uuid,$3::bigint,$4::integer,$5::bigint,$6::integer)::text AS result";
 const r=await c.query(sql,args);assert.equal(r.rowCount,1);return r.rows[0].result;
}
async function transaction(cfg,org,work,member="7"){
 return use(cfg,async c=>{
  await begin(c,org,member);
  try{const r=await work(c);assert.equal((await c.query("COMMIT")).command,"COMMIT");return r;}
  catch(e){await c.query("ROLLBACK");throw e;}
 });
}
async function expectDenied(c,work){
 await c.query("SAVEPOINT denied_check");
 try{await assert.rejects(work(),denied);}
 finally{await c.query("ROLLBACK TO SAVEPOINT denied_check");await c.query("RELEASE SAVEPOINT denied_check");}
}
async function lookup(cfg,args){
 return transaction(cfg,args[0],c=>call(c,"lookup",args),args[2]);
}
test("DBT-G3-03A mismatched payload cannot replay and rolled-back outcome is absent",{timeout:15000},async()=>{
 const args=actor("1",op1);
 assert.equal(await lookup(replacement(),args),null);
 await use(replacement(),async c=>{
  await begin(c,"1");
  try{
   assert.equal(await call(c,"apply",args),"2");
   assert.equal(await call(c,"lookup",args),"2");
   assert.equal(await call(c,"apply",args),"2");
   await c.query("SAVEPOINT mutation_check");
   try{
    let error;
    try{await call(c,"apply",actor("1",op1,3));}catch(e){error=e;}
    if(!error)assert.fail("DBT_OUTCOME_PAYLOAD_BINDING_VIOLATION");
    assert.ok(denied(error));
   }finally{await c.query("ROLLBACK TO SAVEPOINT mutation_check");}
   await expectDenied(c,()=>call(c,"lookup",actor("1",op1,3)));
   await expectDenied(c,async()=>{await scope(c,"1","8");return call(c,"apply",actor("1",op1,2,"8",4));});
   await expectDenied(c,async()=>{await scope(c,"1","8");return call(c,"lookup",actor("1",op1,2,"8",4));});
   await expectDenied(c,async()=>{await scope(c,"1","9");return call(c,"lookup",actor("1",op1,2,"9",5));});
   await expectDenied(c,()=>call(c,"lookup",actor("1",op1,2,"7",3,"2")));
   await expectDenied(c,()=>call(c,"apply",actor("1",op1,0)));
   await expectDenied(c,()=>c.query("SELECT * FROM dbt_b09.outcome"));
   await expectDenied(c,()=>c.query("UPDATE dbt_b09.counter SET total=999"));
   await expectDenied(c,()=>c.query("DELETE FROM dbt_b09.outcome"));
   await expectDenied(c,()=>c.query("SELECT dbt_b09.authorize(1,7,3,1)"));
   assert.equal(await call(c,"lookup",args),"2");
  }finally{await c.query("ROLLBACK");}
 });
 assert.equal(await lookup(replacement(),args),null);
});
test("DBT-G3-03A concurrent duplicate serializes against real PostgreSQL unique reservation",{timeout:15000},async()=>{
 const cfg=tenantConfig("b","b"),args=actor("2",op2,3);
 const first=new Client(cfg),second=new Client(cfg);
 let pending;
 try{
  await first.connect();await second.connect();
  await begin(first,"2");await begin(second,"2");
  assert.equal(await call(first,"apply",args),"3");
  pending=call(second,"apply",args);
  // Attach rejection handler immediately; still await the original promise.
  pending.catch(()=>{});
  await use(cfg,async observer=>{
   const deadline=Date.now()+1000;
   for(;;){
    const r=await observer.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",[second.processID]);
    if(r.rows[0]?.wait_event_type==="Lock")break;
    assert.ok(Date.now()<deadline,"duplicate did not wait on actual database lock");await delay(10);
   }
   await begin(observer,"2");
   assert.equal(await call(observer,"lookup",args),null);
   await observer.query("ROLLBACK");
  });
  assert.equal((await first.query("COMMIT")).command,"COMMIT");
  assert.equal(await pending,"3");
  assert.equal((await second.query("COMMIT")).command,"COMMIT");
 }finally{
  await first.end();if(pending)await pending.catch(()=>{});await second.end();
 }
 assert.equal(await lookup(cfg,args),"3");
 assert.equal(await transaction(cfg,"2",c=>call(c,"apply",actor("2",op3,1))),"4");
 // The same UUID in another organization's DB is not B's outcome.
 assert.equal(await lookup(replacement(),actor("1",op2,3)),null);
 await assert.rejects(transaction(replacement(),"2",c=>call(c,"lookup",args)),denied);
});
test("DBT-G3-03A commit survives simulated lost acknowledgement; exact lookup and replay do not mutate",{timeout:15000},async()=>{
 const cfg=replacement(),args=actor("1",op1);
 let writes=0;
 await assert.rejects((async()=>{
  await transaction(cfg,"1",async c=>{writes++;assert.equal(await call(c,"apply",args),"2");});
  throw Error("synthetic lost acknowledgement after commit");
 })(),/synthetic lost acknowledgement after commit/);
 assert.equal(writes,1);
 assert.equal(await lookup(cfg,args),"2");
 assert.equal(await transaction(cfg,"1",c=>call(c,"apply",args)),"2");
 assert.equal(await transaction(cfg,"1",c=>call(c,"apply",actor("1",op3,3))),"5");
 assert.equal(await lookup(cfg,args),"2");
 await assert.rejects(lookup(cfg,actor("1",op1,2,"8",4)),denied);
 await assert.rejects(lookup(cfg,actor("1",op1,3)),denied);
 assert.equal(await lookup(tenantConfig("b","b"),actor("2",op1)),null);
 for(const store of ["current","witness"]){
  assert.deepEqual(await generation(store,"1"),{generation:"13",secret_reference:"fixture-a-13"});
  assert.deepEqual(await generation(store,"2"),{generation:"100",secret_reference:"fixture-b-100"});
 }
});
