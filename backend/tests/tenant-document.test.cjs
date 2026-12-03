"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {validateDocument,DocumentError}=require("../src/modules/documents/tenant-document.service.js");
test("document metadata is owner typed with real dates and required expiry",()=>{
 const input={document_type:"Driving licence",document_reference:" Synthetic licence ",issued_date:"2026-01-01",expiry_date:"2027-01-01"};
 assert.equal(validateDocument("driver",input).reference,"Synthetic licence");
 assert.throws(()=>validateDocument("vehicle",input),DocumentError);
 for(const patch of [{expiry_date:null},{expiry_date:"2025-01-01"},{issued_date:"2026-02-30"},{document_reference:" "},{document_reference:"a\x00b"}])assert.throws(()=>validateDocument("driver",{...input,...patch}),DocumentError);
 assert.throws(()=>validateDocument("__proto__",input),DocumentError);
});
