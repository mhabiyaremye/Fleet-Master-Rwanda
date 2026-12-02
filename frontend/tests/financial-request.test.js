import test from "node:test";
import assert from "node:assert/strict";
import {parseRwf,validateFinancialPreview} from "../src/features/fleet/finance/financial-request.js";
const vehicles=[{vehicle_id:1}],draft={category:"Maintenance",title:"Repair",justification:"Sample",reference:"",amount:"123.45",vehicleId:"1"};
test("financial amounts use exact integer hundredths",()=>{assert.equal(parseRwf("123.45"),12345n);assert.equal(parseRwf("0.01"),1n);assert.equal(parseRwf("999999999999.99"),99999999999999n);});
test("maintenance preview uses exact vehicle reference",()=>{const r=validateFinancialPreview(draft,vehicles);assert.equal(r.ok,true);assert.equal(r.preview.vehicleId,1);assert.equal(r.preview.amount,12345n);});
test("other expenditure can omit vehicle reference",()=>assert.equal(validateFinancialPreview({...draft,category:"Other",vehicleId:""},vehicles).preview.vehicleId,null));
for(const change of [{amount:"0"},{amount:"-1"},{amount:"1.001"},{amount:"1e3"},{amount:"1000000000000"},{vehicleId:""},{vehicleId:"2"},{category:"Fuel"},{title:" "},{justification:""},{reference:"x".repeat(101)}])test("reject financial preview "+JSON.stringify(change),()=>assert.equal(validateFinancialPreview({...draft,...change},vehicles).ok,false));
