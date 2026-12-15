"use strict";
// Disposable registration adapter. No route mounting, production activation,
// account lookup, grant issuance, or password-only enrollment in this module.
const {createHash,createPublicKey,randomBytes,randomUUID}=require("node:crypto");
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const {generateRegistrationOptions,verifyRegistrationResponse}=require("@simplewebauthn/server");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2B2_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const sha=x=>createHash("sha256").update(x).digest();
const b64=x=>Buffer.from(x).toString("base64url");
const decode=(s,min,max)=>{
 if(typeof s!=="string"||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
 const b=Buffer.from(s,"base64url");return b.length>=min&&b.length<=max&&b64(b)===s?b:null;
};
const originAllowed=s=>typeof s==="string"&&/^https:\/\/localhost:[1-9]\d{0,4}$/.test(s)&&Number(s.split(":").at(-1))<=65535;
const exact=(v,keys)=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
// Only the verified library's ES256 COSE output is converted. This intentionally
// supports a canonical, definite-length five-entry EC2 map, not arbitrary CBOR.
// Unknown/duplicate keys, other algorithms, curves and trailing bytes fail closed.
function verifiedCoseToSpki(bytes){
 const b=Buffer.from(bytes);
 if(b.length!==77||b[0]!==0xa5)throw Error("Unsupported verified COSE profile");
 let p=1;const m=new Map();
 for(let i=0;i<5;i++){
  const t=b[p++],k=t<24?t:t>=32&&t<56?31-t:NaN;
  if(![1,3,-1,-2,-3].includes(k)||m.has(k))throw Error("Invalid COSE key");
  if(k===-2||k===-3){
   if(b[p++]!==0x58||b[p++]!==32||p+32>b.length)throw Error("Invalid coordinate");
   m.set(k,b.subarray(p,p+32));p+=32;
  }else{
   const v=b[p++];m.set(k,v<24?v:v>=32&&v<56?31-v:NaN);
  }
 }
 if(p!==b.length||m.get(1)!==2||m.get(3)!==-7||m.get(-1)!==1||!m.has(-2)||!m.has(-3))throw Error("Invalid EC2 profile");
 const key=createPublicKey({key:{kty:"EC",crv:"P-256",x:b64(m.get(-2)),y:b64(m.get(-3))},format:"jwk"});
 if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1")throw Error("Invalid P-256 key");
 return key.export({type:"spki",format:"der"});
}
async function registrationOptions({userHandle,userName,origin}){
 if(!enabled()||!originAllowed(origin)||!Buffer.isBuffer(userHandle)||userHandle.length!==32||
 typeof userName!=="string"||userName.length>254||!userName.endsWith("@example.invalid"))throw Error("Disposable enrollment only");
 const challenge=randomBytes(32),challengeId=randomUUID();
 const generated=await generateRegistrationOptions({rpName:"Fleet Master disposable enrollment",rpID:"localhost",
 userID:userHandle,userName,challenge,attestationType:"none",supportedAlgorithmIDs:[-7],
 timeout:120000,extensions:{credProps:false},authenticatorSelection:{userVerification:"required",residentKey:"discouraged"}});
 // The pinned generator unconditionally requests credProps. Omit only this
 // informational extension; reject any other unexpected extension request.
 const {extensions,...options}=generated;
 if(extensions!==undefined&&(!extensions||Object.keys(extensions).some(k=>k!=="credProps")))throw Error("Unexpected registration extensions");
 if(extensions?.credProps===true)console.log("ADM06D2B2_CREDPROPS_REQUEST_REMOVED");
 if(options.authenticatorSelection?.userVerification!=="required"||options.attestation!=="none"||options.pubKeyCredParams?.length!==1||options.pubKeyCredParams[0].alg!==-7||options.pubKeyCredParams[0].type!=="public-key")throw Error("Unexpected registration policy");
 if(options.challenge!==b64(challenge)||options.rp.id!=="localhost"||options.user.id!==b64(userHandle))throw Error("Unexpected registration options");
 return {challengeId,challengeDigest:sha(Buffer.from(options.challenge,"ascii")),options};
}
async function verifyEnrollment({response,expectedChallengeDigest,origin}){
 let stage="boundary";
 const deny=()=>{if(enabled())console.log("ADM06D2B2_REGISTRATION_REJECT_"+stage.toUpperCase());return null;};
 try{
  if(!enabled()||!originAllowed(origin)||!Buffer.isBuffer(expectedChallengeDigest)||expectedChallengeDigest.length!==32)return deny();
  stage="envelope";
  if(!response||typeof response!=="object"||Array.isArray(response)||
  !Object.keys(response).every(k=>["id","rawId","type","response","clientExtensionResults","authenticatorAttachment"].includes(k))||
  response.type!=="public-key"||response.id!==response.rawId||
  !decode(response.id,16,256)||!exact(response.clientExtensionResults,[]))return deny();
  stage="response";
  const r=response.response;
  if(!r||typeof r!=="object"||Array.isArray(r)||!Object.keys(r).every(k=>["clientDataJSON","attestationObject","transports"].includes(k)))return deny();
  if(r.transports!==undefined&&(!Array.isArray(r.transports)||r.transports.length>8||r.transports.some(t=>typeof t!=="string"||t.length>32)))return deny();
  stage="encoding";
  const raw=decode(r.clientDataJSON,1,2048);
  if(!raw||!decode(r.attestationObject,1,8192))return deny();
  stage="client_data";
  const json=new TextDecoder("utf-8",{fatal:true}).decode(raw),client=JSON.parse(json);
  if(!(exact(client,["type","challenge","origin","crossOrigin"])||
  (exact(client,["type","challenge","origin","crossOrigin","other_keys_can_be_added_here"])&&typeof client.other_keys_can_be_added_here==="string"))||
  JSON.stringify(client)!==json||client.type!=="webauthn.create"||client.crossOrigin!==false||client.origin!==origin||
  !decode(client.challenge,32,32)||!sha(Buffer.from(client.challenge,"ascii")).equals(expectedChallengeDigest))return deny();
  stage="library";
  const result=await verifyRegistrationResponse({response,expectedChallenge:client.challenge,expectedOrigin:origin,
  expectedRPID:"localhost",requireUserVerification:true,supportedAlgorithmIDs:[-7]});
  if(result.verified!==true||!result.registrationInfo)return deny();
  stage="credential_policy";
  const info=result.registrationInfo,c=info.credential;
  // Only none attestation and the existing single-device credential policy.
  if(info.fmt!=="none"||info.credentialDeviceType!=="singleDevice"||info.credentialBackedUp!==false||
  !c||c.id!==response.id||!Number.isSafeInteger(c.counter)||c.counter<0||c.counter>4294967295)return deny();
  stage="key_conversion";
  return {credentialId:decode(c.id,16,256),spki:verifiedCoseToSpki(c.publicKey),counter:c.counter};
 }catch{return deny();}
}
module.exports={registrationOptions,verifyEnrollment};
