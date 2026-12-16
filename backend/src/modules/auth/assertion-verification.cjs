"use strict";
// Trusted disposable assertion verifier; no HTTP mounting, session or mutation.
const {createHash,createPublicKey,timingSafeEqual}=require("node:crypto");
const {admissionIntegrationAllowed}=require("./shared-auth-admission.mts");
const {verifyAuthenticationResponse}=require("@simplewebauthn/server");
const enabled=()=>admissionIntegrationAllowed(process.env)&&process.env.RUN_ADM06D1_INTEGRATION==="1"&&process.env.RUN_ADM06D2C2_INTEGRATION==="1"&&process.env.RUN_ADM06D2C3_INTEGRATION==="1"&&process.env.TENANT_ONLY_MODE==="true";
const exact=(v,keys)=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const decode=(s,min,max)=>{
 if(typeof s!=="string"||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
 const b=Buffer.from(s,"base64url");return b.length>=min&&b.length<=max&&b.toString("base64url")===s?b:null;
};
const originAllowed=s=>typeof s==="string"&&/^https:\/\/localhost:[1-9]\d{0,4}$/.test(s)&&Number(s.split(":").at(-1))<=65535;
const sha=x=>createHash("sha256").update(x).digest();
const digest=v=>createHash("sha256").update("fmr-preauth-v1:challenge\0","ascii").update(v,"ascii").digest();
// Pure policy predicates, shared with disposable contract tests.
// They validate metadata only; neither predicate establishes authentication.
function clientDataPolicy(client,origin){
 return (exact(client,["type","challenge","origin","crossOrigin"])||
   (exact(client,["type","challenge","origin","crossOrigin","other_keys_can_be_added_here"])&&typeof client.other_keys_can_be_added_here==="string"))&&
   client.type==="webauthn.get"&&client.crossOrigin===false&&client.origin===origin&&!!decode(client.challenge,32,32);
}
function authenticatorPolicy({rpHash,flags,counter,prior}){
 return Buffer.isBuffer(rpHash)&&rpHash.length===32&&timingSafeEqual(rpHash,sha("localhost"))&&
   flags===0x05&&Number.isInteger(counter)&&Number.isInteger(prior)&&prior>=0&&counter>prior&&counter<=4294967295;
}
function createAssertionVerifier({origin}){
 if(!enabled()||!originAllowed(origin))throw Error("Disposable assertion only");
 return async function verifyClaimedAssertion(snapshot,response){
  try{
   if(!enabled()||!snapshot||!Buffer.isBuffer(snapshot.challengeDigest)||snapshot.challengeDigest.length!==32||
     !Buffer.isBuffer(snapshot.credentialId)||snapshot.credentialId.length<16||snapshot.credentialId.length>256||
     !Buffer.isBuffer(snapshot.publicKey)||snapshot.publicKey.length<64||snapshot.publicKey.length>256||
     typeof snapshot.signCount!=="string"||!/^(0|[1-9][0-9]{0,9})$/.test(snapshot.signCount))return null;
   const prior=Number(snapshot.signCount),expectedId=snapshot.credentialId.toString("base64url");
   if(prior>4294967295||!exact(response,["id","rawId","type","clientExtensionResults","response"])||
     response.type!=="public-key"||response.id!==expectedId||response.rawId!==expectedId||
     !exact(response.clientExtensionResults,[]))return null;
   const r=response.response;
   if(!exact(r,["clientDataJSON","authenticatorData","signature","userHandle"])||r.userHandle!==null)return null;
   // Non-discoverable disposable profile: only absent (null) userHandle is accepted.
   const raw=decode(r.clientDataJSON,1,2048),auth=decode(r.authenticatorData,37,37),signature=decode(r.signature,8,80);
   if(!raw||!auth||!signature)return null;
   const json=new TextDecoder("utf-8",{fatal:true}).decode(raw),client=JSON.parse(json);
   if(!clientDataPolicy(client,origin)||JSON.stringify(client)!==json||
     !timingSafeEqual(digest(client.challenge),snapshot.challengeDigest))return null;
   // Fixed profile: RP hash, UP+UV, no extensions, attested data or backup flags.
   const counter=auth.readUInt32BE(33);
   if(!authenticatorPolicy({rpHash:auth.subarray(0,32),flags:auth[32],counter,prior}))return null;
   const key=createPublicKey({key:snapshot.publicKey,format:"der",type:"spki"});
   if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1"||
     !key.export({format:"der",type:"spki"}).equals(snapshot.publicKey))return null;
   const jwk=key.export({format:"jwk"}),x=decode(jwk.x,32,32),y=decode(jwk.y,32,32);
   if(jwk.kty!=="EC"||jwk.crv!=="P-256"||!x||!y)return null;
   const cose=Buffer.concat([Buffer.from([0xa5,1,2,3,0x26,0x20,1,0x21,0x58,32]),x,Buffer.from([0x22,0x58,32]),y]);
   const result=await verifyAuthenticationResponse({response,expectedChallenge:client.challenge,expectedOrigin:origin,expectedRPID:"localhost",
     credential:{id:expectedId,publicKey:cose,counter:prior},requireUserVerification:true});
   const info=result.authenticationInfo;
   if(result.verified!==true||!info||info.newCounter!==counter||info.credentialDeviceType!=="singleDevice"||
     info.credentialBackedUp!==false||info.userVerified!==true)return null;
   // Non-authorizing evidence only. C4 must recheck authority and counter under locks.
   return Object.freeze({newCounter:counter});
  }catch{return null;}
 };
}
module.exports={createAssertionVerifier,clientDataPolicy,authenticatorPolicy};
