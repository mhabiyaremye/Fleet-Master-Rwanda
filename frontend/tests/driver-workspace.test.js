import test from "node:test";
import assert from "node:assert/strict";
import {driverSections,inspectionItems,reviewInspection,reviewDriverReport} from "../src/features/driver/driver-workspace.js";
test("driver navigation exposes only own-account modules",()=>{assert.equal(driverSections.length,9);assert.ok(!driverSections.some(s=>["drivers","financial-requests","admin"].includes(s.id)));});
test("inspection requires all observations",()=>assert.equal(reviewInspection({},""),null));
test("defect needs notes and never certifies safety",()=>{const values=Object.fromEntries(inspectionItems.map(i=>[i,"pass"]));values[inspectionItems[0]]="defect";assert.equal(reviewInspection(values,""),null);assert.equal(reviewInspection(values,"Sample defect").needsAttention,true);});
test("expense reports validate positive amounts",()=>{assert.equal(reviewDriverReport("expenses","Sample","10.25").amount,"10.25");for(const v of ["0","-1","1.001","abc"])assert.equal(reviewDriverReport("expenses","Sample",v),null);});
test("incident and message previews require nonempty details",()=>{assert.equal(reviewDriverReport("incidents"," ",""),null);assert.equal(reviewDriverReport("messages","Sample","").description,"Sample");});
