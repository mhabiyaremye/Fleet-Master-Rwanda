"use strict";
const assert=require("node:assert/strict");
const {Client}=require("pg");
const {existsSync,lstatSync}=require("node:fs");
const {resolve}=require("node:path");
function absent(path){
 try{lstatSync(path);return false;}catch(e){if(e.code==="ENOENT")return true;throw e;}
}
function guard(){
 assert.equal(process.env.CI,"true");
 assert.equal(process.env.DBT_RECOVERY_DRILL,"1");
 assert.ok(absent(resolve(__dirname,"../../.env"))&&absent(resolve(__dirname,"../.env")));
 assert.equal(existsSync(resolve(__dirname,"../../.env")),false);
 for(const k of Object.keys(process.env))assert.ok(["PATH","CI","DBT_RECOVERY_DRILL","DBT_PORT","WITNESS_PORT","LEGACY_PORT","NODE_TEST_CONTEXT","NODE_TEST_WORKER_ID"].includes(k),"unexpected drill environment key");
 const ports=[process.env.DBT_PORT,process.env.WITNESS_PORT,process.env.LEGACY_PORT].map(Number);
 assert.ok(ports.every(p=>Number.isInteger(p)&&p>1024&&p<=65535));
 assert.equal(new Set(ports).size,3);
 return ports;
}
function base(port){return {host:"127.0.0.1",port,ssl:false,connectionTimeoutMillis:1500,statement_timeout:2000,query_timeout:3000,application_name:"fmr-dbt-recovery-ci"};}
function tenantConfig(t,db){
 const [port]=guard();
 assert.ok(["a","b"].includes(t)&&["a","b"].includes(db));
 return {...base(port),user:"fmr_dbt_"+t,password:"ci_only_dbt_"+t+"_password",database:"fmr_dbt_"+db+"_test"};
}
function storeConfig(store,kind){
 const [port,witnessPort]=guard();
 assert.ok(["current","restored","witness"].includes(store));
 assert.ok(["reader","writer"].includes(kind));
 return {...base(store==="witness"?witnessPort:port),user:"fmr_dbt_registry_"+kind,
  password:"ci_only_"+(store==="witness"?"witness":"registry")+"_"+kind+"_password",
  database:store==="witness"?"fmr_dbt_witness_test":store==="restored"?"fmr_dbt_restore_test":"fmr_dbt_registry_test"};
}
async function useStore(store,kind,work){
 const cfg=storeConfig(store,kind),c=new Client(cfg);
 try{
  await c.connect();
  const r=await c.query("SELECT current_database() AS db,current_user AS login,session_user=current_user AS same_role");
  assert.deepEqual(r.rows,[{db:cfg.database,login:cfg.user,same_role:true}]);
  return await work(c);
 }finally{await c.end();}
}
async function advance(store){
 return useStore(store,"writer",async c=>{
  const r=await c.query("SELECT dbt_registry.advance_generation($1::bigint,$2,$3::bigint,$4::bigint,$5,$6) AS advanced",["1","locator-a","11","12","endpoint-a","fixture-a-12"]);
  assert.deepEqual(r.rows,[{advanced:true}]);
 });
}
async function reader(store){
 const {createRecoveryRegistryReader}=await import("../src/config/recovery-registry-reader.mts");
 const transport=source=>async(sql,args,signal)=>{
  assert.ok(!signal.aborted);
  return useStore(source,"reader",async c=>{
   assert.ok(!signal.aborted);
   const r=await c.query(sql,[...args]);assert.ok(!signal.aborted);return r.rows;
  });
 };
 return createRecoveryRegistryReader("test",transport(store),transport("witness"),2,1000);
}
async function generation(store,org){
 return useStore(store,"reader",async c=>{
  const r=await c.query("SELECT credential_generation::text AS generation,secret_reference FROM dbt_registry.tenant_registry WHERE organization_id=$1::bigint",[org]);
  assert.equal(r.rowCount,1);return r.rows[0];
 });
}
async function probe(t,restore=false){
 const c=new Client(tenantConfig(t,t));
 try{
  await c.connect();
  await c.query("BEGIN");
  await c.query("SELECT set_config('fmr.organization_id',$1,true),set_config('fmr.membership_id','7',true)",[t==="a"?"1":"2"]);
  if(restore)await c.query("UPDATE dbt_fixture.probes SET value=$1 WHERE record_id=1",["locator-"+t]);
  const r=await c.query("SELECT value FROM dbt_fixture.probes WHERE record_id=1");
  assert.equal(r.rowCount,1);
  await c.query("COMMIT");return r.rows[0].value;
 }finally{await c.end();}
}
module.exports={guard,tenantConfig,useStore,advance,reader,generation,probe};
