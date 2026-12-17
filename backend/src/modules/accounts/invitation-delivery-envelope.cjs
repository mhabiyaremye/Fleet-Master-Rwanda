"use strict";
const {randomBytes,createCipheriv,createDecipheriv}=require("node:crypto");
const {z}=require("zod");
const {positiveBigintIdSchema}=require("./account-contracts.cjs");
const {invitationDigest}=require("./tenant-invitation-credential.cjs");
const binding=z.strictObject({organizationId:positiveBigintIdSchema,invitationId:z.uuid()});
const payloadSchema=z.strictObject({email:z.string().min(3).max(254),secret:z.string().length(43),expiresAt:z.iso.datetime()});
const envelopeSchema=z.strictObject({version:z.literal(1),keyId:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),nonce:z.string().regex(/^[0-9a-f]{24}$/),tag:z.string().regex(/^[0-9a-f]{32}$/),ciphertext:z.string().regex(/^(?:[0-9a-f]{2}){1,1024}$/)});
function keyCheck(key){if(!Buffer.isBuffer(key)||key.length!==32)throw Error("Delivery key unavailable");}
function aad(scope,keyId){const s=binding.parse(scope);return Buffer.from(JSON.stringify(["fmr-invitation-delivery",1,keyId,s.organizationId,s.invitationId]),"utf8");}
function sealInvitationDelivery(key,keyId,scope,payload){
 keyCheck(key);
 const data=payloadSchema.parse(payload);if(!invitationDigest(data.secret))throw Error("Invalid delivery credential");
 const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,nonce);
 cipher.setAAD(aad(scope,keyId));
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),"utf8"),cipher.final()]);
 return envelopeSchema.parse({version:1,keyId,nonce:nonce.toString("hex"),tag:cipher.getAuthTag().toString("hex"),ciphertext:ciphertext.toString("hex")});
}
function openInvitationDelivery(key,keyId,scope,envelope){
 keyCheck(key);
 const e=envelopeSchema.parse(envelope);if(e.keyId!==keyId)throw Error("Delivery key mismatch");
 const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(e.nonce,"hex"));
 decipher.setAAD(aad(scope,keyId));decipher.setAuthTag(Buffer.from(e.tag,"hex"));
 const p=payloadSchema.parse(JSON.parse(Buffer.concat([decipher.update(Buffer.from(e.ciphertext,"hex")),decipher.final()]).toString("utf8")));
 if(!invitationDigest(p.secret))throw Error("Invalid delivery credential");
 return p;
}
module.exports={sealInvitationDelivery,openInvitationDelivery};
