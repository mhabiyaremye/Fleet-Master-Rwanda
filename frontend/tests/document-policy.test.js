import test from "node:test";
import assert from "node:assert/strict";
import {documentTypes,validateSampleDocument,expiryState} from "../src/features/fleet/documents/document-policy.js";
test("vehicle and driver categories remain distinct",()=>assert.equal(documentTypes.vehicle.some(t=>documentTypes.driver.includes(t)),false));
test("file selection requires matching MIME and extension and safe size",()=>{assert.equal(validateSampleDocument({name:"sample.pdf",type:"application/pdf",size:1}),true);for(const file of [{name:"sample.png",type:"application/pdf",size:1},{name:"sample.pdf",type:"application/pdf",size:0},{name:"sample.pdf",type:"application/pdf",size:10485761},{name:"sample.exe",type:"application/pdf",size:1}])assert.equal(validateSampleDocument(file),false);});
test("sample expiry distinguishes missing, invalid, expired and approaching dates",()=>{for(const [value,expected] of [["","Not specified"],["2027-02-30","Invalid date"],["2026-12-01","Expired"],["2026-12-02","Expires within 30 days"],["2027-01-01","Expires within 30 days"],["2027-01-02","More than 30 days remaining"]])assert.equal(expiryState(value,"2026-12-02"),expected);});
