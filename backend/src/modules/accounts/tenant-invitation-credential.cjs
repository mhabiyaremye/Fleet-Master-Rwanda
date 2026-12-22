"use strict";
const {randomBytes,createHash}=require("node:crypto");
const {proposeEmployeeInvitation}=require("./tenant-onboarding-policy.cjs");

// Internal credential primitive, not an HTTP handler or a confirmed issuance.
// No credential should be delivered until durable persistence is confirmed.
const INVITATION_TTL_MS=24*60*60*1000;
function invitationDigest(secret){
 if(typeof secret!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(secret))return null;
 const bytes=Buffer.from(secret,"base64url");
 if(bytes.length!==32||bytes.toString("base64url")!==secret)return null;
 return createHash("sha256").update(bytes).digest("hex");
}
function prepareInvitationCredential(actorSnapshot,input,nowMs=Date.now()){
 const proposal=proposeEmployeeInvitation(actorSnapshot,input);
 if(!proposal.ok)return proposal;
 if(!Number.isSafeInteger(nowMs)||nowMs<0||nowMs>8640000000000000-INVITATION_TTL_MS)return {ok:false,code:"INVITATION_CLOCK_INVALID"};
 const secret=randomBytes(32).toString("base64url");
 const record=Object.freeze({...proposal.proposal,credentialDigest:invitationDigest(secret),
  issuedAt:new Date(nowMs).toISOString(),expiresAt:new Date(nowMs+INVITATION_TTL_MS).toISOString()});
 return Object.freeze({ok:true,record,secret});
}
module.exports={INVITATION_TTL_MS,invitationDigest,prepareInvitationCredential};
