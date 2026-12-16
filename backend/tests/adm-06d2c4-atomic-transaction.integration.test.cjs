"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {Pool}=require("pg"),{randomUUID}=require("node:crypto");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
if(!admissionIntegrationAllowed(process.env)||process.env.RUN_ADM06D2C4_INTEGRATION!=="1")throw Error("Disposable transaction tests only");
process.env.TENANT_ONLY_MODE="true";
const {runAtomicTransaction}=require("../src/modules/auth/atomic-session-transaction.cjs");
const config={host:"127.0.0.1",port:Number(process.env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_ci",password:"ci_only_app_password",ssl:false,connectionTimeoutMillis:3000};
// Inert fixture row: no password, session, MFA credential or business operation.
// A separate observer connection independently witnesses transaction outcomes.
async function fixture(work){
 const pool=new Pool({...config,max:3}),observer=new Pool({...config,max:1});
 let id;
 try{
  id=(await pool.query("INSERT INTO public.organizations(display_name,slug,status) VALUES('Atomic fixture initial',$1,'active') RETURNING organization_id",[randomUUID()])).rows[0].organization_id;
  const observe=async()=>{const r=await observer.query("SELECT display_name FROM public.organizations WHERE organization_id=$1",[id]);assert.equal(r.rows.length,1);return r.rows[0].display_name;};
  await work({pool,id,observe});
 }finally{
  try{if(id)await pool.query("DELETE FROM public.organizations WHERE organization_id=$1",[id]);}
  finally{await Promise.all([pool.end(),observer.end()]);}
 }
}
test("ADM06D2C4 atomic transaction commits only on confirmed outcome and rolls back partial work",async()=>{
 await fixture(async({pool,id,observe})=>{
  const write=(c,value)=>c.query("UPDATE public.organizations SET display_name=$1 WHERE organization_id=$2",[value,id]);
  let calls=0;
  const denied=await runAtomicTransaction(pool,async c=>{
   calls++;await write(c,"Atomic fixture partial");throw Error("Inert rollback witness");
  });
  assert.deepEqual(denied,{status:"unavailable"});assert.equal(calls,1);
  assert.equal(await observe(),"Atomic fixture initial");
  const accepted=await runAtomicTransaction(pool,async c=>{
   calls++;await write(c,"Atomic fixture intermediate");await write(c,"Atomic fixture complete");
   return "non-secret confirmation";
  });
  assert.deepEqual(accepted,{status:"committed",value:"non-secret confirmation"});
  assert.equal(calls,2);assert.equal(await observe(),"Atomic fixture complete");
 });
 console.log("ADM06D2C4_TRANSACTION_COMMIT_ROLLBACK_VERIFIED");
});
test("ADM06D2C4 real PostgreSQL commit acknowledgement loss fails closed without retry",async()=>{
 await fixture(async({pool,id,observe})=>{
  for(const mode of ["rollback","commit"]){
   let connects=0,calls=0,released=[];
   const wrapped={connect:async()=>{
    connects++;const c=await pool.connect();
    return {query:async(sql,args)=>{
     if(sql==="COMMIT"){
      await c.query(mode==="commit"?"COMMIT":"ROLLBACK");
      throw Error("Synthetic lost acknowledgement");
     }
     return c.query(sql,args);
    },release:destroy=>{released.push(destroy);c.release(destroy);}};
   }};
   const result=await runAtomicTransaction(wrapped,async c=>{
    calls++;await c.query("UPDATE public.organizations SET display_name=$1 WHERE organization_id=$2",["Atomic fixture "+mode,id]);
    return "must not escape uncertain outcome";
   });
   assert.deepEqual(result,{status:"unavailable"});assert.equal(connects,1);assert.equal(calls,1);
   assert.deepEqual(released,[true]);
   assert.equal(await observe(),mode==="commit"?"Atomic fixture commit":"Atomic fixture initial");
  }
 });
 console.log("ADM06D2C4_TRANSACTION_UNCERTAINTY_VERIFIED");
});

test("ADM06D2C4 bounded lock contention rolls back without affecting another transaction",{timeout:20000},async()=>{
 await fixture(async({pool,id,observe})=>{
  const locker=await pool.connect();
  try{
   await locker.query("BEGIN");
   await locker.query("SELECT organization_id FROM public.organizations WHERE organization_id=$1 FOR UPDATE",[id]);
   let calls=0;
   const result=await runAtomicTransaction(pool,async c=>{
    calls++;
    await c.query("UPDATE public.organizations SET display_name=$1 WHERE organization_id=$2",["Must remain uncommitted",id]);
    return "not deliverable";
   },{reportUncertain:true});
   assert.deepEqual(result,{status:"unavailable"});
   assert.equal(calls,1);
   assert.equal(await observe(),"Atomic fixture initial");
   await locker.query("UPDATE public.organizations SET display_name=$1 WHERE organization_id=$2",["Independent confirmed change",id]);
   await locker.query("COMMIT");
   assert.equal(await observe(),"Independent confirmed change");
  }finally{
   try{await locker.query("ROLLBACK");}finally{locker.release();}
  }
 });
 console.log("ADM06D2C4_LOCK_CONTENTION_ROLLBACK_VERIFIED");
});
