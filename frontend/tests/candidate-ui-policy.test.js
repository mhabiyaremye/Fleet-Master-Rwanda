import test from "node:test";
import assert from "node:assert/strict";
import {resolveCandidateUiMode,candidateRoleRoute,candidateRouteAccess,candidatePasswordBounds,candidatePasswordInputAllowed} from "../src/services/candidate-ui-policy.js";
const valid={flag:"1",tenantMode:true,apiBase:"",origin:"https://127.0.0.1:4443"};
test("cookie UI explicit local tenant configuration, invalid opt-in never falls back",()=>{
 assert.equal(resolveCandidateUiMode(valid),"candidate");
 assert.equal(resolveCandidateUiMode({...valid,flag:undefined}),"off");
 assert.equal(resolveCandidateUiMode({...valid,flag:"0"}),"off");
 for(const bad of [{flag:"true"},{tenantMode:false},{apiBase:"https://example.invalid"},{origin:"http://127.0.0.1:4443"},{origin:"https://example.invalid"},{origin:"https://localhost.evil.invalid"},{origin:"https://localhost/path"},{origin:""}])assert.equal(resolveCandidateUiMode({...valid,...bad}),"blocked");
});
test("role route decisions require current authenticated profile and explicit allowed role",()=>{
 for(const [role,path] of [["admin","/admin"],["Driver","/driver"],["Fleet Manager","/fleet-manager"],["Finance Manager","/finance-manager"]]){
  assert.equal(candidateRoleRoute(role),path);
  assert.equal(candidateRouteAccess({status:"authenticated",profile:{role}},[role]),true);
  assert.equal(candidateRouteAccess({status:"authenticated",profile:{role}},["unauthorized"]),false);
  for(const status of ["initial","checking","suspended","anonymous","locked","session-changed","unavailable","login-unconfirmed","logout-unconfirmed","configuration-blocked"])assert.equal(candidateRouteAccess({status,profile:{role}},[role]),false);
 }
 assert.equal(candidateRoleRoute("__proto__"),null);
 assert.equal(candidateRouteAccess({status:"authenticated",profile:null},["admin"]),false);
});

test("recovery-produced passwords remain usable at login and rotation without weakening bcrypt registration",()=>{
 const long="x".repeat(110);
 for(const kind of ["login","rotation","reset"]){
  assert.ok(candidatePasswordBounds(kind).maxLength>=long.length);
  assert.equal(candidatePasswordInputAllowed(kind,long),true);
 }
 assert.equal(candidatePasswordInputAllowed("registration",long),false);
 assert.equal(candidatePasswordInputAllowed("registration","é".repeat(37)),false);
 assert.equal(candidatePasswordInputAllowed("reset","x".repeat(14)),false);
 assert.equal(candidatePasswordInputAllowed("reset","😀".repeat(256)),true);
 assert.equal(candidatePasswordInputAllowed("reset","😀".repeat(257)),false);
 assert.equal(candidatePasswordInputAllowed("login","😀".repeat(257)),false);
});
