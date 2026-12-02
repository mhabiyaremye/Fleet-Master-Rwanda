import test from "node:test";
import assert from "node:assert/strict";
import {validateMessagePreview} from "../src/features/fleet/communications/message-policy.js";
const drivers=[{employee_id:"D-1"}],draft={channel:"driver",recipient:"D-1",topic:"Document request",subject:" Sample ",body:" Test ",reference:""};
test("local driver preview preserves exact recipient and trims text",()=>{const r=validateMessagePreview(draft,drivers);assert.equal(r.ok,true);assert.equal(r.preview.recipient,"D-1");assert.equal(r.preview.subject,"Sample");});
test("Finance preview is role scoped, never a fabricated recipient",()=>{const r=validateMessagePreview({...draft,channel:"finance",topic:"Budget follow-up",recipient:""},drivers);assert.equal(r.ok,true);assert.equal(r.preview.recipient,null);});
for(const change of [{recipient:"D-2"},{topic:"Budget follow-up"},{subject:" "},{body:""},{body:"x".repeat(2001)},{reference:"x".repeat(101)},{channel:"unknown"},{channel:"finance",topic:"Budget follow-up"}])test("reject invalid preview "+Object.keys(change).join(","),()=>assert.equal(validateMessagePreview({...draft,...change},drivers).ok,false));
