"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{Client}=require("pg"),fs=require("node:fs"),path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
assert.equal(process.env.CI,"true");assert.equal(process.env.GITHUB_ACTIONS,"true");
for(const k of Object.keys(process.env))assert.ok(["PATH","CI","GITHUB_ACTIONS","DOR_PORT","DOR_MUTATION","NODE_TEST_CONTEXT","NODE_TEST_WORKER_ID"].includes(k),"unexpected DOR03 env");
for(const p of ["../../.env","../.env"]){try{fs.lstatSync(path.resolve(__dirname,p));assert.fail("environment present");}catch(e){if(e.code!=="ENOENT")throw e;}}
const port=Number(process.env.DOR_PORT);assert.ok(Number.isInteger(port)&&port>1024&&port<=65535);
const mode=process.env.DOR_MUTATION??"";
assert.ok(["","SCOPE","DUPLICATE","CHARGE","READBACK"].includes(mode));
const roles={a1:"fmr_dor_writer_a1",a2:"fmr_dor_writer_a2",b1:"fmr_dor_writer_b1",reader:"fmr_dor_reader_a",admin:"postgres"};
async function open(w,db="fmr_dor_test"){
 const user=roles[w];assert.ok(user);
 const c=new Client({host:"127.0.0.1",port,user,database:db,password:w==="admin"?"ci_only_dbt_bootstrap_password":"ci_only_"+user+"_password",ssl:false,connectionTimeoutMillis:2000,statement_timeout:8000,query_timeout:10000,application_name:"dor03-ci"});
 try{await c.connect();assert.deepEqual((await c.query("SELECT current_database() db,session_user login,current_user=session_user same,current_setting('server_version_num')::int/10000=16 v")).rows,[{db,login:user,same:true,v:true}]);return c;}catch(e){await c.end();throw e;}
}
async function using(w,fn){const c=await open(w);try{return await fn(c);}finally{await c.end();}}
const id=(p,n)=>p+"000000-0000-4000-8000-"+String(n).padStart(12,"0");
const req=(org,n,event=n)=>[String(org),id("11",n),id("31",event),id("51",n),id("91",n),"a".repeat(64)];
const acquire=(c,a)=>call(c,"acquire_fixture",a),observe=(c,a)=>call(c,"observe_fixture",a);
async function call(c,fn,a){return (await c.query("SELECT dor."+fn+"($1,$2,$3,$4,$5,$6) AS ok",a)).rows[0].ok;}
const denied=code=>e=>e.code===code;
const tables=["ownership_operation","ownership_event","ownership_attempt","ownership_head","session_obligation","outcome_obligation","capacity_obligation","publication_receipt","registry_scope_budget"];
async function snapshot(c){const out={};for(const t of tables)out[t]=(await c.query("SELECT row_to_json(x)::text AS row FROM dor."+t+" x ORDER BY row_to_json(x)::text")).rows;return out;}
async function budgets(c){return (await c.query("SELECT reserved::text FROM dor.registry_scope_budget ORDER BY scope,organization_id")).rows.map(x=>x.reserved);}
async function inventory(c,a){const [org,op]=a;const out={};for(const t of tables.slice(0,-1))out[t]=(await c.query("SELECT count(*)::int n FROM dor."+t+" WHERE environment='test' AND organization_id=$1 AND operation_id=$2",[org,op])).rows[0].n;return out;}
const counts=n=>Object.fromEntries(tables.slice(0,-1).map(t=>[t,n]));
async function fixtureMutation(c,kind){
 if(mode!==kind)return;
 const fn=kind==="READBACK"?"observe_fixture":"acquire_fixture";
 const def=(await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d",["dor."+fn+"(text,text,text,text,text,text)"])).rows[0].d;
 const lines=def.split("\n"),marker="DOR03_"+kind;
 assert.equal(lines.filter(l=>l.includes(marker)).length,1);
 const changed=lines.map(l=>!l.includes(marker)?l:kind==="DUPLICATE"?l.replace("RETURN false","RETURN true"):kind==="READBACK"?"":kind==="CHARGE"?"":kind==="SCOPE"?"":l).join("\n");
 await c.query(changed);
}
async function isolated(kind,fn){
 await using("admin",async c=>{
  const before=await snapshot(c);
  const defs=async()=> (await c.query("SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_proc WHERE pronamespace='dor'::regnamespace AND proname IN ('acquire_fixture','observe_fixture') ORDER BY proname")).rows;
  const prior=await defs();
  await c.query("BEGIN");
  try{await fixtureMutation(c,kind);await c.query("SET LOCAL SESSION AUTHORIZATION fmr_dor_writer_a1");await fn(c);}
  finally{await c.query("ROLLBACK");assert.deepEqual(await snapshot(c),before);assert.deepEqual(await defs(),prior);}
 });
}
test("DOR03 scope guard denies peer acquisition",async()=>{
 await isolated("SCOPE",async c=>{
  // Savepoint keeps the denial from aborting the mutation transaction.
  await c.query("SAVEPOINT scope_check");
  let accepted=false;
  try{accepted=await acquire(c,req(2,20));}catch(e){assert.equal(e.code,"42501");await c.query("ROLLBACK TO scope_check");return;}
  assert.fail("DOR03_SCOPE_VIOLATION"); // any non-denial is invalid
 });
});
test("DOR03 duplicate cannot report acquisition",async()=>{
 await isolated("DUPLICATE",async c=>{
  const a=req(1,21);assert.equal(await acquire(c,a),true);
  if(await acquire(c,a)!==false)assert.fail("DOR03_DUPLICATE_VIOLATION");
  assert.equal(await acquire(c,[...a.slice(0,5),"b".repeat(64)]),false);
 });
});
test("DOR03 atomic tenant and global charges",async()=>{
 await isolated("CHARGE",async c=>{
  const a=req(1,22);assert.equal(await acquire(c,a),true);
  await c.query("RESET SESSION AUTHORIZATION");
  if(JSON.stringify(await budgets(c))!==JSON.stringify(["3","2","1"]))assert.fail("DOR03_CHARGE_VIOLATION");
  assert.deepEqual(await inventory(c,a),counts(1));
 });
});
test("DOR03 exact event readback rejects changed binding",async()=>{
 await isolated("READBACK",async c=>{
  const a=req(1,23);assert.equal(await acquire(c,a),true);assert.equal(await observe(c,a),true);
  if(await observe(c,[...a.slice(0,5),"b".repeat(64)])!==false)assert.fail("DOR03_READBACK_VIOLATION");
  for(const i of [2,3,4]){const wrong=[...a];wrong[i]=id("99",i);assert.equal(await observe(c,wrong),false);}
 });
});
test("DOR03 restricted login interface and canonical input",async()=>{
 await using("a1",async c=>{
  for(const q of ["SELECT * FROM dor.ownership_operation","INSERT INTO dor.ownership_head DEFAULT VALUES","UPDATE dor.registry_scope_budget SET reserved=0","SELECT dor.parse_counter('1')","CREATE TABLE dor.denied(id int)"])await assert.rejects(c.query(q),denied("42501"));
  for(const a of [[null,...req(1,24).slice(1)],["01",...req(1,24).slice(1)],["1","invalid",...req(1,24).slice(2)],[...req(1,24).slice(0,5),"bad"]])await assert.rejects(acquire(c,a),denied("22023"));
  await assert.rejects(observe(c,req(2,24)),denied("42501"));
 });
 await using("reader",c=>assert.rejects(acquire(c,req(1,24)),denied("42501")));
 await using("admin",async c=>{
  assert.equal((await c.query("SELECT count(*)::int n FROM pg_roles WHERE rolname LIKE 'fmr_dor_writer_%' AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)")).rows[0].n,0);
  assert.equal((await c.query("SELECT count(*)::int n FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname LIKE 'fmr_dor_writer_%'")).rows[0].n,0);
  for(const w of ["a1","a2","b1"])for(const db of ["fmr_dbt_a_test","fmr_dbt_b_test","fmr_dbt_registry_test"])assert.equal((await c.query("SELECT has_database_privilege($1,$2,'CONNECT') AS ok",[roles[w],db])).rows[0].ok,false);
 });
});
test("DOR03 explicit rollback leaves all obligations and audit unchanged",async()=>{
 await using("admin",async admin=>{
  const before=await snapshot(admin),a=req(1,25);
  await using("a1",async c=>{await c.query("BEGIN");try{assert.equal(await acquire(c,a),true);assert.equal(await observe(c,a),true);assert.deepEqual(await inventory(admin,a),counts(0));}finally{await c.query("ROLLBACK");}});
  assert.deepEqual(await snapshot(admin),before);
  await using("a1",async c=>assert.equal(await observe(c,a),false));
 });
});
test("DOR03 event collision rolls back prior charge and operation",async()=>{
 await using("admin",async admin=>{
  const before=await snapshot(admin),a=req(1,26);a[2]="30000000-0000-4000-8000-000000000001";
  await using("a1",c=>assert.rejects(acquire(c,a),e=>e.code==="23505"&&e.constraint==="ownership_event_event_id_key"));
  assert.deepEqual(await snapshot(admin),before);
 });
});
test("DOR03 competing authenticated workers exactly one committed owner",async()=>{
 const a=req(1,27),b=req(1,27,28),first=await open("a1");let second,admin,pending,committed=false;
 try{
  second=await open("a2");admin=await open("admin");
  const p1=(await first.query("SELECT pg_backend_pid() p")).rows[0].p,p2=(await second.query("SELECT pg_backend_pid() p")).rows[0].p;
  assert.notEqual(p1,p2);await first.query("BEGIN");assert.equal(await acquire(first,a),true);
  pending=acquire(second,b).then(value=>({value}),error=>({error}));
  const deadline=Date.now()+3000;let blocked=false;
  while(Date.now()<deadline){blocked=(await admin.query("SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked",[p1,p2])).rows[0].blocked;if(blocked)break;await delay(15);}
  assert.ok(blocked,"contender did not wait on exact first transaction");
  assert.deepEqual(await inventory(admin,a),counts(0));
  assert.equal((await first.query("COMMIT")).command,"COMMIT");committed=true;
  assert.deepEqual(await pending,{value:false});
  assert.deepEqual(await inventory(admin,a),counts(1));
  assert.equal(await observe(first,a),true);assert.equal(await observe(second,a),false);
  assert.equal(await observe(second,b),false);assert.deepEqual(await budgets(admin),["3","2","1"]);
 }finally{if(!committed)await first.query("ROLLBACK");if(pending)await pending;await first.end();if(second)await second.end();if(admin)await admin.end();}
});
test("DOR03 same operation UUID independently acquired by peer",async()=>{
 const a=req(2,27,29);a[3]=id("52",27);a[4]=id("92",27);
 await using("b1",async c=>{assert.equal(await acquire(c,a),true);assert.equal(await observe(c,a),true);});
 await using("admin",async c=>{assert.deepEqual(await inventory(c,a),counts(1));assert.deepEqual(await budgets(c),["4","2","2"]);});
});
test("DOR03 tenant budget exhaustion denies without additional charge",async()=>{
 await using("admin",async admin=>{
  const before=await snapshot(admin);
  // At global 4/5 and tenant A 2/3: temporarily use an independent fixture limit
  // to isolate the tenant denial, in the same rollback-only trusted transaction.
  await admin.query("BEGIN");
  try{await admin.query("UPDATE dor.registry_scope_budget SET capacity_limit=reserved WHERE scope='tenant' AND organization_id=1");
   await admin.query("SET LOCAL SESSION AUTHORIZATION fmr_dor_writer_a1");assert.equal(await acquire(admin,req(1,30)),false);
  }finally{await admin.query("ROLLBACK");}
  assert.deepEqual(await snapshot(admin),before);
 });
});
test("DOR03 synthetic lost commit acknowledgement reconciles exact event only",async()=>{
 const a=req(1,31),absent=req(1,32);
 await using("a1",async c=>{
  await c.query("BEGIN");assert.equal(await acquire(c,absent),true);await c.query("ROLLBACK");
  // Deliberately withhold a known successful driver response from a synthetic caller.
  // No transport fault, no backend interruption and no automatic retry.
  const commitWithWithheldAck=async()=>{
   await c.query("BEGIN");assert.equal(await acquire(c,a),true);
   const ack=await c.query("COMMIT");assert.equal(ack.command,"COMMIT");
   throw Object.assign(new Error("Synthetic registry acknowledgement unknown"),{code:"DOR03_ACK_UNKNOWN"});
  };
  await assert.rejects(commitWithWithheldAck(),e=>e.code==="DOR03_ACK_UNKNOWN");
 });
 await using("a1",async c=>{assert.equal(await observe(c,a),true);assert.equal(await observe(c,absent),false);});
 await using("a2",c=>observe(c,a).then(v=>assert.equal(v,false)));
 await using("admin",async c=>{assert.deepEqual(await inventory(c,a),counts(1));assert.deepEqual(await inventory(c,absent),counts(0));assert.deepEqual(await budgets(c),["5","3","2"]);});
});
test("DOR03 global exhaustion retains obligations without replay",async()=>{
 await using("admin",async admin=>{
  const before=await snapshot(admin);
  await using("b1",async c=>{assert.equal(await acquire(c,req(2,33)),false);assert.equal(await observe(c,req(2,33)),false);});
  assert.deepEqual(await snapshot(admin),before);
  for(const t of tables.slice(0,-1))assert.equal((await admin.query("SELECT count(*)::int n FROM dor."+t)).rows[0].n,5);
  assert.equal((await admin.query("SELECT count(*)::int n FROM dor.capacity_obligation WHERE state='retained'")).rows[0].n,5);
  assert.equal((await admin.query("SELECT count(*)::int n FROM dor.publication_receipt WHERE state='pending'")).rows[0].n,5);
 });
});
