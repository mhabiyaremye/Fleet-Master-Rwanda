"use strict";
const {withTenantTransaction,withBusinessTenantTransaction}=require("../../middleware/tenant-transaction.js");
const {validOrganizationId}=require("../../middleware/organization-context.js");
const types=Object.freeze({
 vehicle:Object.freeze(["Vehicle registration (carte jaune)","Motor insurance","Technical inspection (Contrôle Technique)","Emissions inspection","Ownership or lease record","Other vehicle document"]),
 driver:Object.freeze(["Driving licence","National identity document (if required)","Professional driving certificate","Other required driver document"])
});
class DocumentError extends Error{constructor(code){super(code==="NOT_FOUND"?"Document resource not found":"Document operation unavailable");this.code=code;}}
function invalid(){throw new DocumentError("INVALID_INPUT");}
function conflict(){throw new DocumentError("DOCUMENT_CONFLICT");}
function owner(kind,id){
 if(kind==="driver"&&validOrganizationId(id))return {kind,id,column:"driver_membership_id"};
 if(kind==="vehicle"&&["number","string"].includes(typeof id)&&/^[1-9]\d*$/.test(String(id))&&Number.isSafeInteger(Number(id))&&Number(id)<=2147483647)return {kind,id:Number(id),column:"vehicle_id"};
 invalid();
}
function note(v,max){if(typeof v!=="string"||!v.trim()||Array.from(v.trim()).length>max||/[\x00-\x1f\x7f]/.test(v))invalid();return v.trim();}
function date(v){
 if(v==null)return null;
 if(typeof v!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)invalid();
 return v;
}
function validateDocument(kind,input){
 if(!Object.hasOwn(types,kind)||!types[kind].includes(input?.document_type))invalid();
 const issued=date(input.issued_date),expiry=date(input.expiry_date);
 if(issued&&expiry&&expiry<issued)invalid();
 if(["Motor insurance","Technical inspection (Contrôle Technique)","Driving licence"].includes(input.document_type)&&!expiry)invalid();
 return {type:input.document_type,reference:note(input.document_reference,200),issued,expiry};
}
function tx(pool,access,roles,work){return withBusinessTenantTransaction(pool,access,{allowedRoles:roles,effect:"write",businessError:DocumentError},work);}
function legacyTx(pool,access,roles,work){return withTenantTransaction(pool,{identity:access?.identity,organizationId:access?.organizationId,allowedRoles:roles},work);}
async function checkOwner(client,ctx,o){
 if(ctx.role==="Driver"&&(o.kind!=="driver"||o.id!==ctx.membershipId))throw new DocumentError("NOT_FOUND");
 const result=o.kind==="vehicle"
 ?await client.query("SELECT vehicle_id FROM public.vehicles WHERE organization_id=$1 AND vehicle_id=$2 FOR SHARE",[ctx.organizationId,o.id])
 :await client.query("SELECT m.membership_id FROM public.organization_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.membership_id=$2 AND m.role='Driver' AND m.status='approved' AND u.status='approved' FOR SHARE OF m,u",[ctx.organizationId,o.id]);
 if(result.rowCount!==1)throw new DocumentError("NOT_FOUND");
}
const fields="document_id::text AS document_id,document_type,document_reference,issued_date::text AS issued_date,expiry_date::text AS expiry_date,status,submitted_by_membership_id::text AS submitted_by_membership_id,submitted_at,reviewed_by_membership_id::text AS reviewed_by_membership_id,reviewed_at,review_note,CASE WHEN expiry_date IS NULL THEN 'not specified' WHEN expiry_date<(clock_timestamp() AT TIME ZONE 'Africa/Kigali')::date THEN 'expired' WHEN expiry_date<=(clock_timestamp() AT TIME ZONE 'Africa/Kigali')::date+30 THEN 'expires within 30 days' ELSE 'valid date' END AS expiry_state";
async function registerTenantDocument(pool,access,kind,id,input){
 const o=owner(kind,id),d=validateDocument(kind,input);
 // Vehicle metadata is registered by Fleet; personal metadata by the owning Driver.
 return tx(pool,access,kind==="vehicle"?["Fleet Manager"]:["Driver"],async(client,ctx)=>{
  await checkOwner(client,ctx,o);
  const {rows:[r]}=await client.query("INSERT INTO public.fleet_documents(organization_id,vehicle_id,driver_membership_id,document_type,document_reference,issued_date,expiry_date,submitted_by_membership_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING "+fields,[ctx.organizationId,kind==="vehicle"?o.id:null,kind==="driver"?o.id:null,d.type,d.reference,d.issued,d.expiry,ctx.membershipId]);
  return r;
 });
}
async function listTenantDocuments(pool,access,kind,id,{after="0",limit=50}={}){
 const o=owner(kind,id);
 if((after!=="0"&&!validOrganizationId(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
 return legacyTx(pool,access,kind==="vehicle"?["Fleet Manager"]:["Fleet Manager","Driver"],async(client,ctx)=>{
  await checkOwner(client,ctx,o);
  // column comes exclusively from the closed owner() allowlist.
  const {rows}=await client.query("SELECT "+fields+",(SELECT f.scan_status FROM public.fleet_document_files f WHERE f.organization_id=fleet_documents.organization_id AND f.document_id=fleet_documents.document_id) AS scan_status FROM public.fleet_documents WHERE organization_id=$1 AND "+o.column+"=$2 AND document_id>$3 ORDER BY document_id LIMIT $4",[ctx.organizationId,o.id,after,limit+1]);
  const documents=rows.slice(0,limit);return {documents,nextCursor:rows.length>limit?documents.at(-1).document_id:null};
 });
}
async function reviewTenantDocument(pool,access,kind,id,documentId,input){
 const o=owner(kind,id);
 if(!validOrganizationId(documentId)||!["accepted","rejected"].includes(input?.decision))invalid();
 const reason=note(input.review_note,2000);
 return tx(pool,access,["Fleet Manager"],async(client,ctx)=>{
  await checkOwner(client,ctx,o);
  const result=await client.query("UPDATE public.fleet_documents SET status=$4,reviewed_by_membership_id=$5,reviewed_at=clock_timestamp(),review_note=$6 WHERE organization_id=$1 AND "+o.column+"=$2 AND document_id=$3 AND status='submitted' AND submitted_by_membership_id<>$5 RETURNING "+fields,[ctx.organizationId,o.id,documentId,input.decision,ctx.membershipId,reason]);
  if(result.rowCount!==1)conflict();return result.rows[0];
 });
}
const {createHash}=require("node:crypto");
const MAX_FILE_BYTES=10*1024*1024;
function validateDocumentBytes(bytes,contentType){
 if(!Buffer.isBuffer(bytes)||bytes.length<8||bytes.length>MAX_FILE_BYTES)invalid();
 // Signature checks reject obvious MIME mismatch, NOT full format validation or malware.
 const pdf=bytes.subarray(0,5).equals(Buffer.from("%PDF-"));
 const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
 const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(!({"application/pdf":pdf,"image/jpeg":jpeg,"image/png":png})[contentType]||!["application/pdf","image/jpeg","image/png"].includes(contentType))invalid();
 return createHash("sha256").update(bytes).digest("hex");
}
async function lockDocument(client,ctx,o,documentId,write=false){
 await checkOwner(client,ctx,o);
 const result=await client.query("SELECT document_id,submitted_by_membership_id::text AS submitter,status FROM public.fleet_documents WHERE organization_id=$1 AND "+o.column+"=$2 AND document_id=$3 "+(write?"FOR UPDATE":"FOR SHARE"),[ctx.organizationId,o.id,documentId]);
 if(result.rowCount!==1)throw new DocumentError("NOT_FOUND");
 return result.rows[0];
}
async function quarantineDocumentFile(pool,access,kind,id,documentId,input){
 const o=owner(kind,id);
 if(!validOrganizationId(documentId))invalid();
 // Copy input before asynchronous work to prevent mutable Buffer mismatch.
 if(!Buffer.isBuffer(input?.bytes)||input.bytes.length>MAX_FILE_BYTES)invalid();
 const bytes=Buffer.from(input.bytes),mime=input.content_type,digest=validateDocumentBytes(bytes,mime);
 try{return await tx(pool,access,kind==="vehicle"?["Fleet Manager"]:["Driver"],async(client,ctx)=>{
  const d=await lockDocument(client,ctx,o,documentId,true);
  if(d.submitter!==ctx.membershipId||d.status!=="submitted")conflict();
  const {rows:[r]}=await client.query("INSERT INTO public.fleet_document_files(organization_id,document_id,content_type,content_bytes,sha256,uploaded_by_membership_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING document_id::text AS document_id,content_type,octet_length(content_bytes) AS byte_length,scan_status,uploaded_at",[ctx.organizationId,documentId,mime,bytes,digest,ctx.membershipId]);
  return r;
 });}catch(e){if(e.code==="23505")conflict();throw e;}
}
// Trusted offline scanner adapter ONLY; do not expose to HTTP or tenant roles.
// Adapter must perform actual malware and complete-format screening and verify digest.
// No scanner is installed or configured by this candidate; pending is fail-closed.
async function recordTrustedScanResult(client,{organizationId,documentId,sha256,verdict,scannerReference}={}){
 if(!validOrganizationId(organizationId)||!validOrganizationId(documentId)||typeof sha256!=="string"||!/^[0-9a-f]{64}$/.test(sha256)||!["clean","blocked"].includes(verdict))invalid();
 const reference=note(scannerReference,200);
 const result=await client.query("UPDATE public.fleet_document_files SET scan_status=$4,scanned_at=clock_timestamp(),scanner_reference=$5 WHERE organization_id=$1 AND document_id=$2 AND sha256=$3 AND scan_status='pending' RETURNING document_id::text AS document_id,scan_status",[organizationId,documentId,sha256,verdict,reference]);
 if(result.rowCount!==1)conflict();return result.rows[0];
}
async function getTenantDocumentFile(pool,access,kind,id,documentId){
 const o=owner(kind,id);
 if(!validOrganizationId(documentId))invalid();
 return tx(pool,access,kind==="vehicle"?["Fleet Manager"]:["Fleet Manager","Driver"],async(client,ctx)=>{
  await lockDocument(client,ctx,o,documentId);
  const {rows:[r]}=await client.query("SELECT content_type,content_bytes,sha256 FROM public.fleet_document_files WHERE organization_id=$1 AND document_id=$2 AND scan_status='clean' FOR SHARE",[ctx.organizationId,documentId]);
  if(!r)throw new DocumentError("NOT_FOUND");
  if(validateDocumentBytes(r.content_bytes,r.content_type)!==r.sha256)conflict();
  // Audit authorization before bytes leave the transaction. Not a delivery receipt.
  await client.query("INSERT INTO public.fleet_document_access_events(organization_id,document_id,accessed_by_membership_id,action) VALUES ($1,$2,$3,'download authorized')",[ctx.organizationId,documentId,ctx.membershipId]);
  return {content_type:r.content_type,bytes:r.content_bytes};
 });
}
module.exports={validateDocument,registerTenantDocument,listTenantDocuments,reviewTenantDocument,validateDocumentBytes,quarantineDocumentFile,recordTrustedScanResult,getTenantDocumentFile,DocumentError};
