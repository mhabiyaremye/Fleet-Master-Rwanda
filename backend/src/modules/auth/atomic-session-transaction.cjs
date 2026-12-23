"use strict";
// Internal disposable transaction boundary, not a session finalizer.
// The future finalizer must separately enforce its dedicated execute-only
// role, claim binding and authority checks. No browser or HTTP invocation.
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2C2_INTEGRATION==="1"&&process.env.RUN_ADM06D2C3_INTEGRATION==="1"&&process.env.RUN_ADM06D2C4_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const unavailable=()=>Object.freeze({status:"unavailable"});
async function runAtomicTransaction(pool,work,{reportUncertain=false}={}){
 if(!enabled()||!pool||typeof pool.connect!=="function"||typeof work!=="function")return unavailable();
 let client,begun=false,destroy=false,commitAttempted=false;
 try{
  client=await pool.connect();
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  begun=true;
  await client.query("SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='3000ms'; SET LOCAL idle_in_transaction_session_timeout='3000ms'");
  const boundary=await client.query("SELECT current_database() AS db");
  if(boundary.rows.length!==1||boundary.rows[0].db!=="fleet_master_assignment_test"||!enabled())throw Error("Disposable transaction only");
  const value=await work(client);
  if(!enabled())throw Error("Disposable transaction disabled");
  commitAttempted=true;
  const result=await client.query("COMMIT");
  begun=false;
  if(result.command!=="COMMIT")throw Error("Commit not confirmed");
  return Object.freeze({status:"committed",value});
 }catch{
  destroy=true;
  if(client&&begun&&!commitAttempted)try{await client.query("ROLLBACK");}catch{}
  // The connection is discarded before the caller may attempt read-only reconciliation.
  return reportUncertain&&commitAttempted?Object.freeze({status:"uncertain"}):unavailable();
 }finally{if(client)client.release(destroy);}
}
module.exports={runAtomicTransaction};
