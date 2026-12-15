"use strict";
// Qualification only: synthetic authenticator material, no production identity or service.
// Executed in a scratch copy of backend with the candidate locked dependency.
const assert=require("node:assert/strict");
const {createHash,generateKeyPairSync,randomBytes,sign}=require("node:crypto");
const {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse}=require("@simplewebauthn/server");
const rpID="localhost",origin="https://localhost:9443";
const hash=x=>createHash("sha256").update(x).digest();
const b64=x=>Buffer.from(x).toString("base64url");
const from64=x=>Buffer.from(x,"base64url");
// Minimal CBOR encoding for the deterministic shapes in this test fixture only.
// This is not an application parser, verifier or implementation of WebAuthn.
function head(major,n){
 assert.ok(Number.isInteger(n)&&n>=0&&n<=65535);
 if(n<24)return Buffer.from([(major<<5)|n]);
 if(n<=255)return Buffer.from([(major<<5)|24,n]);
 const out=Buffer.alloc(3);out[0]=(major<<5)|25;out.writeUInt16BE(n,1);return out;
}
function cbor(v){
 if(Number.isInteger(v))return v>=0?head(0,v):head(1,-1-v);
 if(Buffer.isBuffer(v))return Buffer.concat([head(2,v.length),v]);
 if(typeof v==="string"){const b=Buffer.from(v);return Buffer.concat([head(3,b.length),b]);}
 if(v instanceof Map)return Buffer.concat([head(5,v.size),...Array.from(v,([k,x])=>Buffer.concat([cbor(k),cbor(x)]))]);
 throw Error("Unsupported synthetic CBOR fixture type");
}
function authData(flags,count){
 const out=Buffer.alloc(37);hash(rpID).copy(out);out[32]=flags;out.writeUInt32BE(count,33);return out;
}
function client(type,challenge,where=origin){return Buffer.from(JSON.stringify({type,challenge,origin:where,crossOrigin:false}));}
async function rejected(fn,label){
 let result;
 try{result=await fn();}catch(e){assert.ok(e instanceof Error,label);return;}
 assert.equal(result?.verified,false,label);
}
async function main(){
 for(const fn of [generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse])assert.equal(typeof fn,"function");
 const id=randomBytes(32),userID=randomBytes(32),pair=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),jwk=pair.publicKey.export({format:"jwk"});
 const cose=cbor(new Map([[1,2],[3,-7],[-1,1],[-2,from64(jwk.x)],[-3,from64(jwk.y)]]));
 const reg=await generateRegistrationOptions({rpName:"FMR dependency qualification",rpID,userName:"fixture@example.invalid",userID,attestationType:"none",supportedAlgorithmIDs:[-7],authenticatorSelection:{userVerification:"required",residentKey:"discouraged"}});
 assert.equal(reg.rp.id,rpID);assert.equal(reg.user.id,b64(userID));assert.equal(reg.attestation,"none");assert.deepEqual(reg.pubKeyCredParams.map(x=>x.alg),[-7]);assert.equal(reg.authenticatorSelection.userVerification,"required");
 assert.ok(from64(reg.challenge).length>=32);
 const len=Buffer.alloc(2);len.writeUInt16BE(id.length);
 const registration=(challenge=reg.challenge,where=origin,flags=0x45)=>{
  const raw=Buffer.concat([authData(flags,0),Buffer.alloc(16),len,id,cose]);
  return {id:b64(id),rawId:b64(id),type:"public-key",authenticatorAttachment:"platform",clientExtensionResults:{},response:{clientDataJSON:b64(client("webauthn.create",challenge,where)),attestationObject:b64(cbor(new Map([["fmt","none"],["attStmt",new Map()],["authData",raw]]))),transports:["internal"]}};
 };
 const verifyReg=(response,overrides={})=>verifyRegistrationResponse({response,expectedChallenge:reg.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,supportedAlgorithmIDs:[-7],...overrides});
 await rejected(()=>verifyReg(registration(b64(randomBytes(32)))),"registration wrong challenge");
 await rejected(()=>verifyReg(registration(reg.challenge,"https://other.invalid")),"registration wrong origin");
 await rejected(()=>verifyReg(registration(),{expectedRPID:"other.invalid"}),"registration wrong RP");
 await rejected(()=>verifyReg(registration(reg.challenge,origin,0x41)),"registration missing UV");
 const registered=await verifyReg(registration());
 assert.equal(registered.verified,true);const credential=registered.registrationInfo.credential;
 assert.equal(credential.id,b64(id));assert.equal(credential.counter,0);assert.deepEqual(Buffer.from(credential.publicKey),cose);
 console.log("ADM06D2B0_REGISTRATION_API_VERIFIED");
 const opts=await generateAuthenticationOptions({rpID,allowCredentials:[{id:credential.id,transports:["internal"]}],userVerification:"required"});
 assert.equal(opts.rpId,rpID);assert.equal(opts.userVerification,"required");assert.equal(opts.allowCredentials[0].id,credential.id);assert.notEqual(opts.challenge,reg.challenge);
 const assertion=(challenge=opts.challenge,where=origin,flags=5,count=1,badSignature=false)=>{
  const data=client("webauthn.get",challenge,where),auth=authData(flags,count);
  const sig=sign("sha256",Buffer.concat([auth,hash(data)]),badSignature?generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey:pair.privateKey);
  return {id:b64(id),rawId:b64(id),type:"public-key",authenticatorAttachment:"platform",clientExtensionResults:{},response:{clientDataJSON:b64(data),authenticatorData:b64(auth),signature:b64(sig),userHandle:b64(userID)}};
 };
 const verifyAuth=(response,overrides={})=>verifyAuthenticationResponse({response,expectedChallenge:opts.challenge,expectedOrigin:origin,expectedRPID:rpID,credential,requireUserVerification:true,...overrides});
 await rejected(()=>verifyAuth(assertion(b64(randomBytes(32)))),"authentication wrong challenge");
 await rejected(()=>verifyAuth(assertion(opts.challenge,"https://other.invalid")),"authentication wrong origin");
 await rejected(()=>verifyAuth(assertion(),{expectedRPID:"other.invalid"}),"authentication wrong RP");
 await rejected(()=>verifyAuth(assertion(opts.challenge,origin,1)),"authentication missing UV");
 await rejected(()=>verifyAuth(assertion(opts.challenge,origin,5,1,true)),"authentication wrong signature");
 const signed=assertion(),verified=await verifyAuth(signed);
 assert.equal(verified.verified,true);assert.equal(verified.authenticationInfo.newCounter,1);
 await rejected(()=>verifyAuth(signed,{credential:{...credential,counter:1}}),"non-increasing signature counter");
 console.log("ADM06D2B0_AUTHENTICATION_API_VERIFIED");
 // Database-backed one-use challenge consumption and actual browser ceremonies
 // belong to D.2B/C; a library call alone is not a complete replay defense.
}
main().catch(e=>{console.error("Synthetic WebAuthn compatibility test failed",e.message);process.exitCode=1;});
