"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {validateFuelDraft,FuelBudgetError}=require("../src/modules/fuel-planning/tenant-fuel.service.js");
const item={vehicle_id:1,energy_type:"hybrid",requested_litres:"1.25",price_per_litre:"1.01",requested_kwh:"0.25",price_per_kwh:"1.01",is_included:true};
const input={budget_month:"2027-01",justification:"Synthetic estimate",items:[item]};
test("fuel arithmetic rounds combined line cost once and ignores supplied totals",()=>{
 const result=validateFuelDraft({...input,items:[{...item,estimated_cost:"999"}]});
 assert.equal(result.total,"1.52");assert.equal(result.items[0].estimated_cost,"1.52");
 assert.equal(validateFuelDraft({...input,items:[{...item,is_included:false}]}).total,"0.00");
});
test("fuel validation rejects malformed quantities, incompatible energy, duplicate IDs and overflow",()=>{
 for(const patch of [{requested_litres:1},{requested_litres:"-1"},{requested_litres:"1.001"},{energy_type:"electric"},{energy_type:"diesel"},{requested_litres:"9999999999.99",price_per_litre:"9999999999.99"},{is_included:"true"}])assert.throws(()=>validateFuelDraft({...input,items:[{...item,...patch}]}),FuelBudgetError);
 assert.throws(()=>validateFuelDraft({...input,items:[item,{...item,vehicle_id:"1"}]}),FuelBudgetError);
 assert.throws(()=>validateFuelDraft({...input,budget_month:"2027-13"}),FuelBudgetError);
});

const {submitTenantFuelBudget,decideTenantFuelBudget}=require("../src/modules/fuel-planning/tenant-fuel.service.js");
test("fuel submission and decision reject invalid identifiers and decision notes",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 await assert.rejects(submitTenantFuelBudget(pool,{},"01"),FuelBudgetError);
 for(const input of [{decision:"paid",decision_note:"OK"},{decision:"approved",decision_note:" "},{decision:"rejected",decision_note:"x".repeat(2001)}])await assert.rejects(decideTenantFuelBudget(pool,{},1,input),FuelBudgetError);
});
