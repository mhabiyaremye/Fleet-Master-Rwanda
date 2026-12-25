// Inactive transport candidate. No storage, global auth state, or bearer fallback.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CSRF=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const methods=new Set(["GET","HEAD","POST","PUT","PATCH","DELETE"]);
const safe=new Set(["GET","HEAD"]);
const mimeTypes=new Set(["application/pdf","image/jpeg","image/png"]);
const maxJsonRequest=64*1024, maxJsonResponse=2*1024*1024, maxFile=10*1024*1024;
const legacyRoots=new Set(["vehicles","fuel-planning","accounts","approval","rejected","deactivated","reactivate","get-pending-users","get-all-users","get-deactivated-users","get-rejected-users"]);
const tenantRoots=new Set(["vehicles","drivers","employees","trips","maintenance","fuel-budgets","documents","message-contacts","messages"]);
const authPaths={
 legacy:{login:"/login",me:"/auth/me",logout:"/logout",register:"/register",clearStale:"/session/clear-stale"},
 tenant:{login:"/api/tenant/auth/login",me:"/api/tenant/auth/me",logout:"/api/tenant/auth/logout",clearStale:"/api/tenant/auth/session/clear-stale",privilegedBegin:"/api/tenant/auth/privileged/begin",privilegedComplete:"/api/tenant/auth/privileged/complete",recover:"/api/tenant/auth/recovery/request",consumeRecovery:"/api/tenant/auth/recovery/consume",registerInvited:"/api/tenant/onboarding/registration",verifyEmail:"/api/tenant/onboarding/verification"}
};
const optionKeys=new Set(["path","method","json","file","responseType","signal"]);
export class CookieApiError extends Error {
 constructor(code){super(code);this.name="CookieApiError";this.code=code;}
}
const reject=code=>{throw new CookieApiError(code);};
function snapshot(context){
 if(!context||!Number.isSafeInteger(context.generation)||context.generation<0)reject("INVALID_SESSION_CONTEXT");
 const {generation,sessionVersion=null,csrfToken=null,signal}=context;
 if((sessionVersion===null)!==(csrfToken===null) ||
   (sessionVersion!==null&&(typeof sessionVersion!=="string"||!UUID.test(sessionVersion)||typeof csrfToken!=="string"||!CSRF.test(csrfToken))) ||
   (signal!==undefined&&!(signal instanceof AbortSignal)))reject("INVALID_SESSION_CONTEXT");
 return {generation,sessionVersion,csrfToken,signal};
}
function businessPath(mode,path){
 // Only root-relative, canonical path segments. Encoded path separators/dot
 // segments are rejected; queries can be percent encoded but never contain
 // auth secrets. No caller-selected origin, auth endpoint, or mode fallback.
 if(typeof path!=="string"||path.length>4096||!path.startsWith("/")||path.includes("\\")||path.includes("#"))reject("INVALID_ENDPOINT");
 // Explicit code-unit checks preserve the C0/space/DEL restriction without
 // a control-character regex or an ESLint exemption.
 for(let i=0;i<path.length;i++){
  const code=path.charCodeAt(i);
  if(code<=32||code===127)reject("INVALID_ENDPOINT");
 }
 const [pathname]=path.split("?",1);
 if(!/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(pathname))reject("INVALID_ENDPOINT");
 const segments=pathname.slice(1).split("/");
 const root=mode==="tenant"?segments[2]:segments[0];
 if(mode==="tenant"?(segments[0]!=="api"||segments[1]!=="tenant"||(!tenantRoots.has(root)&&path!=="/api/tenant/invitations")):!legacyRoots.has(root))reject("INVALID_ENDPOINT");
 const query=path.indexOf("?");
 if(query>=0){
  const parameters=new URLSearchParams(path.slice(query+1));
  for(const key of parameters.keys())if(/^(?:token|access_token|password|authorization|csrf|csrfToken|sessionVersion|session_version|credential)$/i.test(key))reject("INVALID_ENDPOINT");
 }
 return path;
}
function filePath(path){return /^\/api\/tenant\/documents\/(?:driver|vehicle)\/[1-9]\d*\/[1-9]\d*\/file$/.test(path);}
function fileDownloadPath(path){return /^\/api\/tenant\/documents\/(?:driver|vehicle)\/[1-9]\d*\/[1-9]\d*\/file\/download$/.test(path);}
function encodeJson(value){
 if(!value||typeof value!=="object"||Array.isArray(value))reject("INVALID_REQUEST_BODY");
 let body;
 try{body=JSON.stringify(value);}catch{reject("INVALID_REQUEST_BODY");}
 if(typeof body!=="string"||!body.startsWith("{")||new TextEncoder().encode(body).length>maxJsonRequest)reject("INVALID_REQUEST_BODY");
 return body;
}
async function boundedBytes(response,limit){
 const length=response.headers.get("Content-Length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))reject("RESPONSE_TOO_LARGE");
 if(!response.body)return new Uint8Array();
 const reader=response.body.getReader(),chunks=[];
 let total=0,done=false;
 try{
  while(true){
   const part=await reader.read();
   if(part.done){done=true;break;}
   total+=part.value.byteLength;
   if(total>limit)reject("RESPONSE_TOO_LARGE");
   chunks.push(part.value);
  }
 }finally{
  if(!done){try{await reader.cancel();}catch{/* no raw error */}}
  reader.releaseLock();
 }
 const bytes=new Uint8Array(total);
 let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return bytes;
}
async function decode(response,type){
 const contentType=(response.headers.get("Content-Type")??"").split(";")[0].trim().toLowerCase();
 if(response.status===204||type==="empty"&&response.ok)return null;
 if(response.ok&&type==="blob"){
  if(!mimeTypes.has(contentType))reject("INVALID_RESPONSE");
  const bytes=await boundedBytes(response,maxFile);
  if(bytes.length<8)reject("INVALID_RESPONSE");
  return new Blob([bytes],{type:contentType});
 }
 if(contentType!=="application/json"){
  if(!response.ok){await response.body?.cancel();return null;}
  reject("INVALID_RESPONSE");
 }
 const bytes=await boundedBytes(response,maxJsonResponse);
 let value;
 try{value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{reject("INVALID_RESPONSE");}
 if(!value||typeof value!=="object"||Array.isArray(value))reject("INVALID_RESPONSE");
 return value;
}

/** Context is supplied by the future in-memory session controller. Every context
 * change must advance generation and abort its old signal. Transport never
 * commits auth state, redirects UI, retries, or exposes a raw Response.
 * The generation returned with results must be checked at the consumer's
 * eventual UI commit as well. Auth-cookie changes require separate serialization. */
export function createCookieApiClient({mode,getContext,fetchImpl=globalThis.fetch}={}){
 if(!Object.hasOwn(authPaths,mode)||typeof getContext!=="function"||typeof fetchImpl!=="function")reject("INVALID_CLIENT_CONFIGURATION");
 async function request(operation,options={}){
  if(!options||typeof options!=="object"||Object.keys(options).some(k=>!optionKeys.has(k)))reject("INVALID_REQUEST_OPTIONS");
  const {path,method:providedMethod,json,file,responseType,signal}=options;
  const context=snapshot(getContext());
  const business=operation==="business";
  if(!business&&!Object.hasOwn(authPaths[mode],operation))reject("INVALID_ENDPOINT");
  const endpoint=business?businessPath(mode,path):authPaths[mode][operation];
  const method=business?(providedMethod??"GET"):operation==="me"?"GET":"POST";
  if(!methods.has(method)||(!business&&(path!==undefined||providedMethod!==undefined)))reject("INVALID_REQUEST_OPTIONS");
  if(business&&endpoint==="/api/tenant/invitations"&&method!=="POST")reject("INVALID_ENDPOINT");
  const type=responseType??(method==="HEAD"||operation==="logout"||operation==="clearStale"||operation==="consumeRecovery"?"empty":"json");
  if(!["json","blob","empty"].includes(type)||(!business&&responseType!==undefined)||
     (type==="blob"&&(!business||!(method==="GET"&&filePath(endpoint)||method==="POST"&&fileDownloadPath(endpoint))))||
     (method==="HEAD"&&type!=="empty")||
     (signal!==undefined&&!(signal instanceof AbortSignal)))reject("INVALID_REQUEST_OPTIONS");
  if((business||operation==="logout")&&context.sessionVersion===null)reject("SESSION_REQUIRED");
  if((safe.has(method)||operation==="logout"||operation==="clearStale")&&(json!==undefined||file!==undefined))reject("INVALID_REQUEST_BODY");
  if(["login","register","privilegedBegin","privilegedComplete","recover","consumeRecovery","registerInvited","verifyEmail"].includes(operation)&&json===undefined)reject("INVALID_REQUEST_BODY");
  if(["registerInvited","verifyEmail"].includes(operation)&&context.sessionVersion!==null)reject("SESSION_REVALIDATION_REQUIRED");
  if(json!==undefined&&file!==undefined||type==="blob"&&(json!==undefined||file!==undefined))reject("INVALID_REQUEST_BODY");
  const headers=new Headers({Accept:type==="blob"?"application/pdf, image/jpeg, image/png":"application/json"});
  if(!safe.has(method))headers.set("X-FMR-Request","1");
  if(business||operation==="logout"||(["login","privilegedBegin","privilegedComplete"].includes(operation)&&context.sessionVersion!==null)){
   headers.set("X-FMR-Session-Version",context.sessionVersion);
   if(!safe.has(method))headers.set("X-FMR-CSRF",context.csrfToken);
  }
  let body;
  if(json!==undefined){body=encodeJson(json);headers.set("Content-Type","application/json");}
  if(file!==undefined){
   if(!business||method!=="PUT"||!filePath(endpoint)||!(file instanceof Blob)||!mimeTypes.has(file.type)||file.size<8||file.size>maxFile)reject("INVALID_REQUEST_BODY");
   body=file;headers.set("Content-Type",file.type);
  }
  const combined=AbortSignal.any([AbortSignal.timeout(file!==undefined||type==="blob"?30000:20000),...(signal?[signal]:[]),...(context.signal?[context.signal]:[])]);
  function checkCurrent(){
   const now=snapshot(getContext());
   if(now.generation!==context.generation||now.sessionVersion!==context.sessionVersion||now.csrfToken!==context.csrfToken)reject("STALE_RESPONSE");
   if(combined.aborted)reject("REQUEST_UNCONFIRMED");
  }
  try{
   checkCurrent();
   const response=await fetchImpl(endpoint,{method,headers,body,signal:combined,mode:"same-origin",credentials:"same-origin",redirect:"error",cache:"no-store",referrerPolicy:"same-origin"});
   checkCurrent();
   const decoded=await decode(response,type);
   checkCurrent();
   if(response.ok&&(operation==="login"||operation==="me"||operation==="privilegedComplete")){
    // Never silently accept a legacy bearer response from an unpaired server.
    if(!decoded||Object.hasOwn(decoded,"token")||Object.hasOwn(decoded,"accessToken")||
       decoded.success!==true||typeof decoded.sessionVersion!=="string"||!UUID.test(decoded.sessionVersion)||
       typeof decoded.csrfToken!=="string"||!CSRF.test(decoded.csrfToken)||!decoded.profile)reject("AUTH_CONTRACT_MISMATCH");
   }
   const code=!response.ok&&typeof decoded?.code==="string"&&/^[A-Z][A-Z0-9_]{0,63}$/.test(decoded.code)?decoded.code:null;
   const retry=response.headers.get("Retry-After");
   const retryAfter=response.status===429&&retry!==null&&/^[1-9]\d{0,5}$/.test(retry)?Number(retry):null;
   return Object.freeze({ok:response.ok,status:response.status,data:response.ok?decoded:null,code,retryAfter,
    generation:context.generation,sessionRejected:business&&(response.status===401||(response.status===409&&code==="SESSION_CHANGED"))});
  }catch(error){
   if(error instanceof CookieApiError)throw error;
   // Mutation delivery/commit may be uncertain; never automatically retry.
   reject("REQUEST_UNCONFIRMED");
  }
 }
 return Object.freeze({request});
}
