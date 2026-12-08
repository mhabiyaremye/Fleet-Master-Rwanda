"use strict";
// Read committed blobs, never working tree/untracked files, environment values or source excerpts.
const {execFileSync}=require("node:child_process");
const {TextDecoder}=require("node:util");
const assert=require("node:assert/strict");
const git=(args)=>execFileSync("git",args,{maxBuffer:64*1024*1024});
const rules={
 browserStorage:/\b(?:sessionStorage|localStorage|indexedDB|document\s*\.\s*cookie|cookieStore)\b/i,
 bearer:/\b(?:Authorization|Bearer|jsonwebtoken|jwt|JWT_SECRET|verifyTenantToken|verifyCredentials)\b/i,
 credentialFields:/\b(?:token|token_digest|credential_kind|sessionVersion|session_version|csrfToken|csrf|sessionCredential|opaqueAccess)\b/i,
 transport:/\b(?:fetch|apiFetch|tenantRequest|XMLHttpRequest|axios|WebSocket|EventSource|sendBeacon|credentials)\b/i,
 authRoutes:/\/(?:api\/tenant\/auth|auth\/me|login|logout|register|session\/clear-stale|create-account|accounts|get-rejected-users)\b/i,
 authority:/\b(?:ProtectedRoute|authenticateUser|authenticateTenant|authorizeRoles|resolveOrganizationContext|allowedRoles|tenantAccess|readOpaqueSession|withOpaqueTenantTransaction|withTenantTransaction|consumeOpaqueTransactionGrant|readOpaqueLegacyOwnProfile|req\s*\.\s*user)\b/i,
 profileLifecycle:/\b(?:endSession|expireRejectedSession|resolveLoginDestination|DashboardProfile|LogoutButton|displayProfile|BroadcastChannel|visibilitychange|AbortController|AbortSignal|storage)\b/i,
 modeAndIngress:/\b(?:TENANT_ONLY_MODE|TENANT_INTEGRATION_ENABLED|VITE_TENANT_ONLY_MODE|VITE_API_BASE_URL|trust proxy|configureHttpSecurity|configureStagingAccess|staging-access|SameSite|HttpOnly|Set-Cookie|Content-Security-Policy|X-FMR-[A-Za-z-]+|CORS)\b/i,
 filesAndAudit:/\b(?:createObjectURL|revokeObjectURL|FormData|content_bytes|fleet_document_files|fleet_document_access_events|download|upload|arrayBuffer|FOR SHARE|FOR UPDATE)\b/i,
 databaseSession:/\b(?:user_sessions|last_activity_at|revoked_at|expires_at|fleet_master_runtime|fleet_master_operations_read|fleet_master_legacy_profile)\b/i,
 roleRouting:/\b(?:Fleet Manager|Finance Manager|Driver|membershipId|organizationId|membership_id|organization_id)\b/
};
function matches(source){
 const result={};
 for(const [i,line] of source.split(/\r?\n/).entries()){
  for(const [category,re] of Object.entries(rules)){
   if(re.test(line))(result[category]??=[]).push(i+1);
  }
 }
 return result;
}
function selfTest(){
 const result=matches('const t=sessionStorage.getItem("token");\nfetch("/login", {headers:{Authorization:"Bearer synthetic"}});\nawait withTenantTransaction(pool, access, work);\nconst x=await response.arrayBuffer();\n');
 assert.deepEqual(result.browserStorage,[1]);
 assert.deepEqual(result.transport,[2]);
 assert.deepEqual(result.authRoutes,[2]);
 assert.deepEqual(result.authority,[3]);
 assert.deepEqual(result.filesAndAudit,[4]);
 assert.equal(JSON.stringify(result).includes("synthetic"),false);
}
function classify(path){
 if(path.startsWith("docs/")||/\.(md|rst)$/i.test(path)||path==="LICENSE")return "documentation";
 if(/(^|\/)(tests?|__tests__)(\/|$)|\.(test|spec)\.[^.]+$/i.test(path))return "tests";
 if(path.startsWith("frontend/src/"))return "frontend-runtime";
 if(path.startsWith("backend/src/"))return "backend-runtime";
 if(/(^|\/)(migrations|privileges)\//.test(path))return "database";
 return "configuration-and-tooling";
}
function scan(ref){
 if(ref!=="HEAD"&&!/^[a-f0-9]{40}$/.test(ref))throw Error("Use HEAD or exact commit SHA");
 const commit=git(["rev-parse","--verify",ref+"^{commit}"]).toString().trim();
 const entries=git(["ls-tree","-r","-z",commit]).toString("utf8").split("\0").filter(Boolean);
 const files=[],excluded=[],counts={};
 const decoder=new TextDecoder("utf-8",{fatal:true});
 for(const entry of entries){
  const tab=entry.indexOf("\t"),metadata=entry.slice(0,tab),path=entry.slice(tab+1);
  const [mode,type,oid]=metadata.split(" ");
  if(type!=="blob"||mode==="120000"){excluded.push({path,reason:"non-regular-blob"});continue;}
  if(/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(path)){excluded.push({path,reason:"dependency-lockfile"});continue;}
  const raw=git(["cat-file","blob",oid]);
  if(raw.includes(0)){excluded.push({path,reason:"binary"});continue;}
  let source;try{source=decoder.decode(raw);}catch{excluded.push({path,reason:"non-UTF8"});continue;}
  const group=classify(path);
  const categories=matches(source);
  counts[group]=(counts[group]??0)+1;
  files.push({path,group,lines:source.split(/\r?\n/).length,categories});
 }
 assert.equal(files.length+excluded.length,entries.length,"Every tracked entry must be accounted for");
 const categoryCounts=Object.fromEntries(Object.keys(rules).map(category=>[category,files.filter(f=>Object.hasOwn(f.categories,category)).length]));
 return {commit,trackedEntries:entries.length,scannedTextFiles:files.length,excluded,counts,categoryCounts,files,
  limitations:"Lexical matches only. No claim of semantic completeness: aliases, dynamic dispatch, generated code, indirect imports and untracked runtime configuration require manual review. No raw source, credentials or environment values included."};
}
selfTest();
if(process.argv[2]==="--self-test"){process.stdout.write("Inventory self-test passed\n");}
else process.stdout.write(JSON.stringify(scan(process.argv[2]??"HEAD"),null,2)+"\n");
