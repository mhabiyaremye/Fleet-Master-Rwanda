import test from "node:test";
import assert from "node:assert/strict";
import {financeSections,sampleVariance,reviewSampleDecision} from "../src/features/finance/finance-workspace.js";
test("Finance navigation excludes driver documents and operational controls",()=>{assert.equal(financeSections.length,9);assert.ok(!financeSections.some(s=>["drivers","documents","vehicles","admin"].includes(s.id)));});
test("variance uses exact signed hundredths",()=>{assert.equal(sampleVariance("100.10","100.11").variance,1n);assert.equal(sampleVariance("100.10","99.99").variance,-11n);assert.equal(sampleVariance("0","0").variance,0n);assert.equal(sampleVariance("-1","0"),null);});
test("sample approval cannot exceed requested amount",()=>{assert.equal(reviewSampleDecision("approve","Sample","100","100.01"),null);assert.equal(reviewSampleDecision("approve","Sample","100","50").approved,5000n);assert.equal(reviewSampleDecision("approve","Sample","100","0"),null);});
test("return or rejection requires notes and cannot grant authorization",()=>{for(const decision of ["reject","return"]){assert.equal(reviewSampleDecision(decision," ","100","50"),null);assert.equal(reviewSampleDecision(decision,"Sample","100","50").approved,null);}});
