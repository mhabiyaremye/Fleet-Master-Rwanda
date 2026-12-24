import {test} from "node:test";
import assert from "node:assert/strict";
import {createCookieApiClient,CookieApiError} from "../src/services/cookie-api.js";
const version="12345678-1234-4321-9876-123456789abc",csrf="A".repeat(43);
const auth={success:true,profile:{firstname:"Synthetic",role:"Driver"},sessionVersion:version,csrfToken:csrf};
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json",...headers}});
function fixture({mode="tenant",context={generation:1,sessionVersion:version,csrfToken:csrf},response=()=>json({success:true})}={}){
 let state=context;const calls=[];
 const client=createCookieApiClient({mode,getContext:()=>state,fetchImpl:async(path,options)=>{calls.push({path,options});return response(path,options);}});
 return {client,calls,setContext:value=>{state=value;}};
}
const code=expected=>error=>error instanceof CookieApiError&&error.code===expected;
test("authenticated reads use same-origin transport and server session version without bearer",async()=>{
 const {client,calls}=fixture();
 const result=await client.request("business",{path:"/api/tenant/vehicles?limit=20"});
 const {path,options}=calls[0];assert.equal(path,"/api/tenant/vehicles?limit=20");
 assert.equal(options.credentials,"same-origin");assert.equal(options.mode,"same-origin");assert.equal(options.redirect,"error");
 assert.equal(options.cache,"no-store");assert.equal(options.headers.get("X-FMR-Session-Version"),version);
 assert.equal(options.headers.get("Authorization"),null);assert.equal(options.headers.get("X-FMR-CSRF"),null);
 assert.equal(result.generation,1);assert.equal(result.ok,true);
});
test("unsafe requests attach central origin marker and session-bound CSRF",async()=>{
 const {client,calls}=fixture();
 await client.request("business",{path:"/api/tenant/trips",method:"POST",json:{purpose:"Test"}});
 const o=calls[0].options;assert.equal(o.headers.get("X-FMR-Request"),"1");assert.equal(o.headers.get("X-FMR-CSRF"),csrf);
 assert.equal(o.headers.get("Content-Type"),"application/json");assert.deepEqual(JSON.parse(o.body),{purpose:"Test"});
});
test("absolute, encoded traversal, auth bypass and wrong-mode paths fail before network",async()=>{
 const {client,calls}=fixture();
 for(const path of ["https://evil.example/","//evil.example","/api/tenant/../vehicles","/api/tenant/%2e%2e/vehicles","/api/tenant/vehicles%2f","/api/tenant/vehicles\\evil","/api/tenant/auth/me","/vehicles","/api/tenant/vehicles?token=secret","/api/tenant/vehicles#x"]){
  await assert.rejects(client.request("business",{path}),code("INVALID_ENDPOINT"));
 }
 assert.equal(calls.length,0);
});
test("caller cannot supply headers, credentials, redirect or override auth routes",async()=>{
 const {client,calls}=fixture();
 for(const patch of [{headers:{Authorization:"Bearer synthetic"}},{credentials:"include"},{redirect:"follow"},{mode:"cors"}]){
  await assert.rejects(client.request("business",{path:"/api/tenant/vehicles",...patch}),code("INVALID_REQUEST_OPTIONS"));
 }
 await assert.rejects(client.request("me",{path:"/api/tenant/vehicles"}),code("INVALID_REQUEST_OPTIONS"));
 assert.equal(calls.length,0);
});
test("public auth routes are fixed by mode; login rotation includes previous proof",async()=>{
 const {client,calls,setContext}=fixture({response:()=>json(auth)});
 setContext({generation:0});
 await client.request("login",{json:{email:"test@example.test",password:"synthetic"}});
 assert.equal(calls[0].path,"/api/tenant/auth/login");assert.equal(calls[0].options.headers.get("X-FMR-Request"),"1");
 assert.equal(calls[0].options.headers.get("X-FMR-CSRF"),null);
 await client.request("me");assert.equal(calls[1].path,"/api/tenant/auth/me");assert.equal(calls[1].options.headers.get("X-FMR-Session-Version"),null);
 setContext({generation:1,sessionVersion:version,csrfToken:csrf});
 await client.request("login",{json:{email:"test@example.test",password:"synthetic"}});
 assert.equal(calls[2].options.headers.get("X-FMR-CSRF"),csrf);
 await assert.rejects(client.request("register",{json:{}}),code("INVALID_ENDPOINT"));
 const legacy=fixture({mode:"legacy",context:{generation:0}});
 await legacy.client.request("register",{json:{email:"test@example.test"}});
 assert.equal(legacy.calls[0].path,"/register");
});
test("business calls require context and legacy bearer auth responses fail closed",async()=>{
 const f=fixture({context:{generation:0},response:()=>json({success:true,token:"synthetic",role:"Driver"})});
 await assert.rejects(f.client.request("business",{path:"/api/tenant/vehicles"}),code("SESSION_REQUIRED"));
 await assert.rejects(f.client.request("me"),code("AUTH_CONTRACT_MISMATCH"));
 assert.equal(f.calls.length,1);
});
test("JSON bounds, safe method bodies and binary transfer constraints are validated",async()=>{
 const f=fixture();
 await assert.rejects(f.client.request("business",{path:"/api/tenant/vehicles",json:{}}),code("INVALID_REQUEST_BODY"));
 await assert.rejects(f.client.request("business",{path:"/api/tenant/trips",method:"POST",json:{text:"a".repeat(65536)}}),code("INVALID_REQUEST_BODY"));
 const file=new Blob(["%PDF-1.7 synthetic"],{type:"application/pdf"});
 await assert.rejects(f.client.request("business",{path:"/api/tenant/vehicles",method:"PUT",file}),code("INVALID_REQUEST_BODY"));
 await f.client.request("business",{path:"/api/tenant/documents/driver/2/3/file",method:"PUT",file});
 assert.equal(f.calls[0].options.body,file);assert.equal(f.calls[0].options.headers.get("X-FMR-CSRF"),csrf);
});
test("binary download consumes bounded blob and rejects incorrect content type",async()=>{
 const path="/api/tenant/documents/vehicle/2/3/file";
 const f=fixture({response:()=>new Response("%PDF-1.7 synthetic",{headers:{"Content-Type":"application/pdf"}})});
 const r=await f.client.request("business",{path,responseType:"blob"});
 assert.equal(r.data.type,"application/pdf");assert.equal(await r.data.text(),"%PDF-1.7 synthetic");
 const wrong=fixture({response:()=>json({success:true})});
 await assert.rejects(wrong.client.request("business",{path,responseType:"blob"}),code("INVALID_RESPONSE"));
 const large=fixture({response:()=>new Response("small",{headers:{"Content-Type":"application/pdf","Content-Length":"10485761"}})});
 await assert.rejects(large.client.request("business",{path,responseType:"blob"}),code("RESPONSE_TOO_LARGE"));
});
test("late response after context switch is discarded, including during body streaming",async()=>{
 let release;
 const response=new Promise(resolve=>{release=resolve;});
 const f=fixture({response:()=>response});
 const pending=f.client.request("business",{path:"/api/tenant/vehicles"});
 f.setContext({generation:2,sessionVersion:version,csrfToken:csrf});release(json({success:true}));
 await assert.rejects(pending,code("STALE_RESPONSE"));
 let streamController,started;
 const reading=new Promise(resolve=>{started=resolve;});
 const stream=new ReadableStream({start(c){streamController=c;},pull(){started();}});
 const g=fixture({response:()=>new Response(stream,{headers:{"Content-Type":"application/json"}})});
 const late=g.client.request("business",{path:"/api/tenant/vehicles"});
 await reading;
 g.setContext({generation:3});
 streamController.enqueue(new TextEncoder().encode('{"success":true}'));streamController.close();
 await assert.rejects(late,code("STALE_RESPONSE"));
});
test("rejections preserve only sanitized code and generation; no auto retry",async()=>{
 for(const [status,body,rejected] of [[401,{code:"SESSION_INVALID",message:"private"},true],[409,{code:"SESSION_CHANGED"},true],[409,{code:"RECORD_CONFLICT"},false],[429,{code:"AUTH_THROTTLED"},false]]){
  const f=fixture({response:()=>json(body,status,{"Retry-After":"9"})});
  const r=await f.client.request("business",{path:"/api/tenant/trips",method:"POST",json:{purpose:"Test"}});
  assert.equal(r.data,null);assert.equal(r.sessionRejected,rejected);assert.equal(f.calls.length,1);
  if(status===429)assert.equal(r.retryAfter,9);
 }
 const f=fixture({response:()=>{throw Error("private network error");}});
 await assert.rejects(f.client.request("logout"),code("REQUEST_UNCONFIRMED"));assert.equal(f.calls.length,1);
});
test("aborted requests fail closed before fetch",async()=>{
 const controller=new AbortController();controller.abort();
 const f=fixture();
 await assert.rejects(f.client.request("business",{path:"/api/tenant/vehicles",signal:controller.signal}),code("REQUEST_UNCONFIRMED"));
 assert.equal(f.calls.length,0);
});

test("every raw ASCII control character, space and DEL in a URL is rejected before fetch",async()=>{
 const {client,calls}=fixture();
 for(const value of [...Array.from({length:33},(_,i)=>i),127]){
  const char=String.fromCharCode(value);
  for(const path of ["/api/tenant/vehicles"+char,"/api/tenant/vehicles?limit=20"+char]){
   await assert.rejects(client.request("business",{path}),code("INVALID_ENDPOINT"));
  }
 }
 assert.equal(calls.length,0);
 await client.request("business",{path:"/api/tenant/vehicles?search=vehicle%20one"});
 assert.equal(calls.length,1);
});

test("audited binary download uses POST and session-bound CSRF without a body",async()=>{
 const path="/api/tenant/documents/driver/2/3/file/download";
 const f=fixture({response:()=>new Response("%PDF-1.7 synthetic",{headers:{"Content-Type":"application/pdf"}})});
 const r=await f.client.request("business",{path,method:"POST",responseType:"blob"});
 assert.equal(r.ok,true);assert.equal(r.data.type,"application/pdf");
 assert.equal(f.calls[0].options.headers.get("X-FMR-Request"),"1");
 assert.equal(f.calls[0].options.headers.get("X-FMR-CSRF"),csrf);
 assert.equal(f.calls[0].options.headers.get("X-FMR-Session-Version"),version);
 assert.equal(f.calls[0].options.body,undefined);
 await assert.rejects(f.client.request("business",{path,responseType:"blob"}),code("INVALID_REQUEST_OPTIONS"));
 await assert.rejects(f.client.request("business",{path,method:"POST",responseType:"blob",json:{}}),code("INVALID_REQUEST_BODY"));
 await assert.rejects(f.client.request("business",{path:path.replace("/download",""),method:"POST",responseType:"blob"}),code("INVALID_REQUEST_OPTIONS"));
 assert.equal(f.calls.length,1);
});

test("candidate invitation issuance is only the exact write endpoint with central proof",async()=>{
 const f=fixture();
 await f.client.request("business",{path:"/api/tenant/invitations",method:"POST",json:{email:"synthetic@example.test",employeeId:"INV-1",role:"Driver"}});
 assert.equal(f.calls[0].options.headers.get("X-FMR-CSRF"),csrf);
 assert.equal(f.calls[0].options.headers.get("Authorization"),null);
 for(const path of ["/api/tenant/invitations?limit=10","/api/tenant/invitations/123/revoke","/api/tenant/invitations/acceptance"])await assert.rejects(f.client.request("business",{path,method:"POST",json:{}}),code("INVALID_ENDPOINT"));
 await assert.rejects(f.client.request("business",{path:"/api/tenant/invitations"}),code("INVALID_ENDPOINT"));
 assert.equal(f.calls.length,1);
});
