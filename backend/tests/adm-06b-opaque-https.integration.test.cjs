"use strict";
const {test,before,beforeEach,after}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,randomBytes,X509Certificate,createHash}=require("node:crypto");
const {mkdtempSync,readFileSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join,resolve}=require("node:path");
const {execFileSync,spawn}=require("node:child_process");
const https=require("node:https"),http=require("node:http");
const {Pool}=require("pg"),bcrypt=require("bcryptjs");
const {admissionIntegrationAllowed}=require("../src/modules/auth/shared-auth-admission.mts");
const env=process.env;
if(!admissionIntegrationAllowed(env)||env.RUN_ADM06B_INTEGRATION!=="1"||env.TEST_TENANT_RUNTIME_PASSWORD!=="ci_only_runtime_password")throw Error("ADM06B disposable CI only");
env.TENANT_ONLY_MODE="true";
// Existing credential service must run under the restricted runtime, not fixture owner.
env.DB_USER="fleet_master_runtime";env.DB_PASSWORD="ci_only_runtime_password";
const {verifyCredentials}=require("../src/modules/auth/auth.service.js");
const runtime=require("../src/config/database.js");
const {createAdmissionIntegration}=require("../src/modules/auth/admitted-credential-verifier.mts");
const {digestSessionCredential}=require("../src/modules/auth/session-credential.js");
const {assertTenantRuntime}=require("../src/config/tenant-runtime-guard.js");
const {createHarness}=require("./helpers/adm-06b-https-harness.cjs");
const admission=createAdmissionIntegration(randomBytes(32)),csrfKey=randomBytes(32);
const owner=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_ci",password:"ci_only_app_password",ssl:false,connectionTimeoutMillis:5000});
const tag=randomUUID(),email=tag+"@example.invalid",password="synthetic-"+tag;
const root="/api/tenant/auth",vehicles="/api/tenant/vehicles";
let dir,cert,pin,server,plain,origin,app,user,A,B,memberA,memberB,va,vb,verified=false,verifyCalls=0;
const rows=async(q,p=[])=>(await owner.query(q,p)).rows;
const listen=async s=>{await new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",ok)});return s.address().port;};
const close=async s=>{if(s?.listening)await new Promise(ok=>s.close(ok));};
before(async()=>{
 assert.deepEqual((await rows("SELECT current_database() AS db,session_user AS login"))[0],{db:"fleet_master_assignment_test",login:"fleet_master_ci"});
 await assertTenantRuntime(runtime);verified=true;
 // Prior ADM06A suite ended with zero outstanding leases. Reset synthetic
 // admission key only at this explicit fixture boundary, never on live paths.
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");
 await admission.pool.query("UPDATE fmr_auth_admission.guard SET key_fingerprint=NULL");
 user=(await rows("INSERT INTO public.users(email,password,role,status) VALUES($1,$2,'Driver','approved') RETURNING id",[email,await bcrypt.hash(password,10)]))[0].id;
 const org=async s=>(await rows("INSERT INTO public.organizations(display_name,slug,status) VALUES('Opaque CI fixture',$1,'active') RETURNING organization_id",[tag+"-"+s]))[0].organization_id;
 A=await org("a");B=await org("b");
 const member=async(o,r)=>(await rows("INSERT INTO public.organization_memberships(organization_id,user_id,role,status,employee_id) VALUES($1,$2,$3,'approved',$4) RETURNING membership_id",[o,user,r,randomUUID()]))[0].membership_id;
 memberA=await member(A,"Fleet Manager");memberB=await member(B,"Driver");
 const vehicle=async(o,s)=>(await rows("INSERT INTO public.vehicles(plate_number,make,model,year,organization_id) VALUES($1,'Synthetic','Test',2022,$2) RETURNING vehicle_id",["S"+tag.slice(0,8)+s,o]))[0].vehicle_id;
 va=await vehicle(A,"A");vb=await vehicle(B,"B");
 dir=mkdtempSync(join(tmpdir(),"fmr-adm06b-"));
 const certPath=join(dir,"cert.pem"),keyPath=join(dir,"key.pem");
 execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",keyPath,"-out",certPath,"-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1"],{stdio:"ignore"});
 cert=readFileSync(certPath);
 pin=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
 server=https.createServer({key:readFileSync(keyPath),cert},(req,res)=>app(req,res));
 origin="https://127.0.0.1:"+await listen(server);
 app=createHarness({pool:runtime,acquire:admission.acquire,verify:async args=>{verifyCalls++;return verifyCredentials(args);},csrfKey,expectedOrigin:origin,vehicleIds:[va,vb]});
 plain=http.createServer(app);await listen(plain);
});
beforeEach(async()=>{
 await admission.pool.query("DELETE FROM fmr_auth_admission.leases");
 await admission.pool.query("DELETE FROM fmr_auth_admission.buckets");
 await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[user]);
 await owner.query("UPDATE public.vehicles SET make='Synthetic' WHERE vehicle_id=ANY($1::int[])",[[va,vb]]);
 verifyCalls=0;
});
after(async()=>{
 try{
  await Promise.all([close(server),close(plain)]);
  if(verified&&user!==undefined){
   await owner.query("DELETE FROM public.user_sessions WHERE user_id=$1",[user]);
   await owner.query("DELETE FROM public.organization_memberships WHERE user_id=$1",[user]);
   await owner.query("DELETE FROM public.users WHERE id=$1",[user]);
  }
  if(verified){for(const v of [va,vb])if(v)await owner.query("DELETE FROM public.vehicles WHERE vehicle_id=$1",[v]);for(const o of [A,B])if(o)await owner.query("DELETE FROM public.organizations WHERE organization_id=$1",[o]);}
 }finally{if(dir)rmSync(dir,{recursive:true,force:true});await Promise.all([owner.end(),runtime.end(),admission.pool.end()]);}
});
function request(path,{method="GET",headers={},body,plainHttp=false}={}){
 return new Promise((ok,fail)=>{
  const payload=body===undefined?undefined:JSON.stringify(body);
  const options={method,headers:{...(payload===undefined?{}:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)}),...headers},timeout:20000,agent:false};
  const target=plainHttp?"http://127.0.0.1:"+plain.address().port+path:origin+path;
  const req=(plainHttp?http:https).request(target,{...options,...(plainHttp?{}:{ca:cert,rejectUnauthorized:true})},res=>{
   let raw="";res.setEncoding("utf8");res.on("data",x=>{raw+=x});res.on("end",()=>{try{ok({status:res.statusCode,headers:res.headers,body:raw?JSON.parse(raw):null})}catch(e){fail(e)}});
  });
  req.on("error",fail);req.on("timeout",()=>req.destroy(Error("HTTPS request timeout")));req.end(payload);
 });
}
const provenance=()=>({Origin:origin,"X-FMR-Request":"1"});
const credentials=(organizationId=A,overrides={})=>({email,password,organizationId,...overrides});
const login=(body=credentials(),headers=provenance())=>request(root+"/login",{method:"POST",headers,body});
function session(r){
 assert.equal(r.status,200);assert.equal(r.headers["cache-control"],"no-store");
 assert.equal(r.headers["set-cookie"].length,1);
 const cookie=r.headers["set-cookie"][0];
 assert.match(cookie,/^__Host-fmr_session=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
 const maxAge=Number(cookie.match(/Max-Age=(\d+)/)[1]);assert.ok(maxAge>0&&maxAge<=28800);
 const pair=cookie.split(";")[0],credential=pair.slice(pair.indexOf("=")+1);
 assert.equal(Buffer.from(credential,"base64url").length,32);
 assert.equal(JSON.stringify(r.body).includes(credential),false);
 assert.deepEqual(Object.keys(r.body).sort(),["csrfToken","expiresAt","lastActivityAt","profile","sessionVersion","success"]);
 return {pair,credential,body:r.body};
}
const proof=s=>({...provenance(),Cookie:s.pair,"X-FMR-Session-Version":s.body.sessionVersion,"X-FMR-CSRF":s.body.csrfToken});
const me=s=>request(root+"/me",{headers:{Cookie:s.pair}});
const logout=(s,patch={})=>request(root+"/logout",{method:"POST",headers:{...proof(s),...patch}});
const record=async s=>(await rows("SELECT id,token_digest,credential_kind,session_version,organization_id::text,membership_id::text,created_at,last_activity_at,expires_at,revoked_at,revocation_reason FROM public.user_sessions WHERE token_digest=$1",[digestSessionCredential(s.credential)]))[0];
const total=async()=>(await rows("SELECT count(*)::int AS n FROM public.user_sessions WHERE user_id=$1",[user]))[0].n;
test("ADM06B TLS admission, real credential verification and digest-only cookie issuance",async()=>{
 const invalids=[
  await login(credentials(),{...provenance(),Origin:"https://foreign.invalid",Referer:origin+"/"}),
  await login(credentials(),{"X-FMR-Request":"1"}),
  await login(credentials(),{...provenance(),Authorization:"Bearer synthetic"}),
  await request(root+"/login",{method:"POST",headers:{...provenance(),Host:new URL(origin).host,"X-Forwarded-Proto":"https"},body:credentials(),plainHttp:true}),
  await login(credentials(),{...provenance(),"X-Forwarded-Proto":"https"})
 ];
 assert.ok(invalids.every(r=>r.status===403&&!r.headers["set-cookie"]));assert.equal(verifyCalls,0);assert.equal(await total(),0);
 const wrong=await login(credentials(A,{password:"incorrect"})),unknown=await login(credentials(A,{email:"unknown-"+email}));
 assert.equal(wrong.status,401);assert.equal(unknown.status,401);assert.deepEqual(wrong.body,unknown.body);
 assert.equal((await login(credentials("999999999999"))).status,401);
 assert.equal(await total(),0);
 const s=session(await login(credentials(),{Referer:origin+"/","X-FMR-Request":"1"})),r=await record(s);
 assert.equal(r.credential_kind,"opaque_v1");assert.equal(r.organization_id,A);assert.equal(r.membership_id,memberA);
 assert.equal(r.session_version,s.body.sessionVersion);assert.ok(r.token_digest.equals(digestSessionCredential(s.credential)));
 assert.notEqual(r.token_digest.toString("base64url"),s.credential);
 assert.equal(r.expires_at-r.created_at,28800000);assert.equal(r.created_at.getTime(),r.last_activity_at.getTime());
 assert.equal(s.body.profile.role,"Fleet Manager");
 assert.equal((await request(root+"/me",{headers:{Cookie:"__Host-fmr_session="+r.token_digest.toString("base64url")}})).status,401);
 assert.equal((await login(credentials(A,{password:"incorrect"}))).status,401);
 assert.equal((await login(credentials(A,{password:"incorrect"}))).status,401);
 const limited=await login();assert.equal(limited.status,429);assert.ok(Number(limited.headers["retry-after"])>=1);
 assert.equal(verifyCalls,6);assert.equal(await total(),1);
 console.log("ADM06B_TLS_ADMISSION_DIGEST_VERIFIED");
});
test("ADM06B CSRF, version, bearer rejection and real tenant transaction isolation",async()=>{
 const s=session(await login()),r=await record(s);
 await owner.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '9 minutes' FROM t WHERE id=$1",[r.id]);
 const baseline=await record(s);
 assert.equal((await me(s)).status,200);
 const get=await request(vehicles,{headers:proof(s)});assert.equal(get.status,200);assert.deepEqual(get.body.rows,[{vehicle_id:va,make:"Synthetic"}]);
 for(const patch of [{"X-FMR-CSRF":randomBytes(32).toString("base64url")},{"X-FMR-Session-Version":randomUUID()},{Origin:"https://foreign.invalid"},{Authorization:"Bearer synthetic"},{Cookie:s.pair+"; "+s.pair}]){
  const result=await request(vehicles,{method:"POST",headers:{...proof(s),...patch},body:{vehicleId:va}});
  assert.ok([401,403,409].includes(result.status));
 }
 const missing=proof(s);delete missing["X-FMR-CSRF"];
 assert.equal((await request(vehicles,{method:"POST",headers:missing,body:{vehicleId:va}})).status,403);
 assert.equal((await request(vehicles,{method:"POST",headers:proof(s),body:{vehicleId:vb}})).status,403);
 assert.equal((await request(vehicles,{method:"POST",headers:proof(s),body:{vehicleId:va,organizationId:B}})).status,400);
 assert.equal((await record(s)).last_activity_at.getTime(),baseline.last_activity_at.getTime());
 const updated=await request(vehicles,{method:"POST",headers:proof(s),body:{vehicleId:va}});assert.equal(updated.status,200);
 assert.ok((await record(s)).last_activity_at>baseline.last_activity_at);assert.equal((await record(s)).expires_at.getTime(),baseline.expires_at.getTime());
 assert.deepEqual(await rows("SELECT vehicle_id,make FROM public.vehicles WHERE vehicle_id=ANY($1::int[]) ORDER BY vehicle_id",[[va,vb]]),[{vehicle_id:va,make:"Opaque fixture updated"},{vehicle_id:vb,make:"Synthetic"}].sort((a,b)=>a.vehicle_id-b.vehicle_id));
 const legacyId=randomUUID(),legacyExpiry=Math.floor(Date.now()/1000)+3600;
 await owner.query("INSERT INTO public.user_sessions(id,user_id,organization_id,membership_id,expires_at) VALUES($1,$2,$3,$4,to_timestamp($5))",[legacyId,user,A,memberA,legacyExpiry]);
 const {audience,issuer}=require("../src/middleware/tenant-authentication.js");
 const legacyToken=require("jsonwebtoken").sign({userId:user,sid:legacyId,organizationId:A,exp:legacyExpiry},process.env.JWT_SECRET,{algorithm:"HS256",audience,issuer});
 assert.equal((await request(root+"/me",{headers:{Authorization:"Bearer "+legacyToken}})).status,403);
 assert.equal((await request(vehicles,{headers:{...proof(s),Authorization:"Bearer "+legacyToken}})).status,403);
 assert.equal((await request(root+"/me",{headers:{Cookie:"__Host-fmr_session="+legacyToken}})).status,401);
 console.log("ADM06B_CSRF_RLS_ACTIVITY_VERIFIED");
});
test("ADM06B live membership, role, organization and idle/absolute expiration over HTTPS",async()=>{
 const s=session(await login()),r=await record(s);
 await owner.query("UPDATE public.organization_memberships SET role='Driver' WHERE membership_id=$1",[memberA]);
 try{assert.equal((await me(s)).body.profile.role,"Driver");assert.equal((await request(vehicles,{headers:proof(s)})).status,403);}finally{await owner.query("UPDATE public.organization_memberships SET role='Fleet Manager' WHERE membership_id=$1",[memberA]);}
 await owner.query("UPDATE public.organization_memberships SET status='deactivated' WHERE membership_id=$1",[memberA]);
 try{assert.equal((await me(s)).status,401);assert.equal((await request(vehicles,{headers:proof(s)})).status,401);}finally{await owner.query("UPDATE public.organization_memberships SET status='approved' WHERE membership_id=$1",[memberA]);}
 await owner.query("UPDATE public.organizations SET status='suspended' WHERE organization_id=$1",[A]);
 try{assert.equal((await me(s)).status,401);}finally{await owner.query("UPDATE public.organizations SET status='active' WHERE organization_id=$1",[A]);}
 await owner.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '1 hour',expires_at=t.n+interval '7 hours',last_activity_at=t.n-interval '10 minutes 1 second' FROM t WHERE id=$1",[r.id]);
 assert.equal((await me(s)).status,401);assert.equal((await request(vehicles,{method:"POST",headers:proof(s),body:{vehicleId:va}})).status,401);
 const fresh=session(await login()),f=await record(fresh);
 await owner.query("WITH t AS (SELECT clock_timestamp() AS n) UPDATE public.user_sessions SET created_at=t.n-interval '8 hours 1 second',expires_at=t.n-interval '1 second',last_activity_at=t.n-interval '2 seconds' FROM t WHERE id=$1",[f.id]);
 assert.equal((await me(fresh)).status,401);
 const clear=await request(root+"/session/clear-stale",{method:"POST",headers:{...provenance(),Cookie:fresh.pair}});
 assert.equal(clear.status,204);assert.match(clear.headers["set-cookie"][0],/^__Host-fmr_session=; Max-Age=0;/);
 console.log("ADM06B_LIVE_AUTHORITY_EXPIRY_VERIFIED");
});
test("ADM06B concurrent rotation, old proof replay and scoped logout",async()=>{
 const s=session(await login());
 const missing=await login(credentials(B),{...provenance(),Cookie:s.pair});assert.equal(missing.status,409);assert.equal(verifyCalls,1);
 const results=await Promise.all([login(credentials(B),proof(s)),login(credentials(B),proof(s))]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(results.find(r=>r.status===409).headers["set-cookie"],undefined);
 const next=session(results.find(r=>r.status===200));assert.notEqual(next.credential,s.credential);assert.notEqual(next.body.sessionVersion,s.body.sessionVersion);assert.notEqual(next.body.csrfToken,s.body.csrfToken);
 assert.equal(next.body.profile.organizationId,B);assert.equal(next.body.profile.membershipId,memberB);
 assert.equal((await record(s)).revocation_reason,"session_rotated");assert.equal((await me(s)).status,401);assert.equal((await me(next)).status,200);
 assert.equal((await request(vehicles,{headers:proof(next)})).status,403);
 assert.equal((await logout(next,{"X-FMR-CSRF":s.body.csrfToken})).status,403);
 const stale=await logout(next,{"X-FMR-Session-Version":s.body.sessionVersion});assert.equal(stale.status,409);assert.equal(stale.headers["set-cookie"],undefined);
 const other=session(await login());
 const done=await logout(next);assert.equal(done.status,204);assert.match(done.headers["set-cookie"][0],/^__Host-fmr_session=; Max-Age=0;.*Path=\/; Secure; HttpOnly; SameSite=Lax$/);
 assert.equal((await record(next)).revocation_reason,"user_logout");assert.equal((await me(next)).status,401);assert.equal((await me(other)).status,200);
 assert.equal((await logout(next)).status,409);
 console.log("ADM06B_ROTATION_LOGOUT_REPLAY_VERIFIED");
});
test("ADM06B actual Chromium HTTPS cookie transport and database lifecycle", {timeout:120000},async()=>{
 const fixture={origin,pin,email,password,organizationId:A,peerOrganizationId:B,vehicleId:va,foreignVehicleId:vb};
 const script=resolve(__dirname,"../../frontend/tests/browser/opaque_session_workflow.py");
 await new Promise((ok,fail)=>{
  const child=spawn("python3",[script],{env:{...process.env,FMR_OPAQUE_BROWSER_FIXTURE:JSON.stringify(fixture)},stdio:["ignore","pipe","pipe"]});
  let out="",err="";child.stdout.on("data",x=>{out+=x});child.stderr.on("data",x=>{err+=x});
  const timer=setTimeout(()=>{child.kill("SIGKILL");fail(Error("Opaque Chromium timeout"));},100000);
  child.once("error",e=>{clearTimeout(timer);fail(e);});
  child.once("close",code=>{clearTimeout(timer);if(code===0&&out.includes("ADM06B_CHROMIUM_COOKIE_TRANSPORT_PASSED"))ok();else fail(Error("Opaque Chromium acceptance failed (exit "+code+"): "+err.slice(-1800)));});
 });
 const sessions=await rows("SELECT credential_kind,organization_id::text,revocation_reason,octet_length(token_digest) AS bytes FROM public.user_sessions WHERE user_id=$1 ORDER BY created_at",[user]);
 assert.deepEqual(sessions,[{credential_kind:"opaque_v1",organization_id:A,revocation_reason:"session_rotated",bytes:32},{credential_kind:"opaque_v1",organization_id:B,revocation_reason:"user_logout",bytes:32}]);
 assert.equal((await rows("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[va]))[0].make,"Opaque fixture updated");
 assert.equal((await rows("SELECT make FROM public.vehicles WHERE vehicle_id=$1",[vb]))[0].make,"Synthetic");
 assert.equal((await admission.pool.query("SELECT count(*)::int AS n FROM fmr_auth_admission.leases")).rows[0].n,0);
 console.log("ADM06B_CHROMIUM_COOKIE_TRANSPORT_VERIFIED");
});
