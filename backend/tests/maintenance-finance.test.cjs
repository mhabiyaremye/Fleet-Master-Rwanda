"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {submitMaintenanceBudget,decideMaintenanceBudget,listMaintenanceBudgets,FinancialRequestError}=require("../src/modules/maintenance/maintenance-finance.service.js");
const pool={connect(){throw Error("Unexpected connection");}};
test("financial submissions reject nonexact and out-of-range amounts before database access",async()=>{
 for(const value of [1,"0","0.00","1e3","-1","1.001","10000000000","01","NaN",null])await assert.rejects(submitMaintenanceBudget(pool,{},{vehicle_id:1,requested_amount:value,justification:"Repair"}),FinancialRequestError);
});
test("financial decisions require explicit status, amount and reason",async()=>{
 for(const input of [{decision:"approved",approved_amount:"0",decision_note:"OK"},{decision:"rejected",approved_amount:"1",decision_note:"No"},{decision:"approved",approved_amount:"1",decision_note:" "},{decision:"submitted",decision_note:"OK"}])await assert.rejects(decideMaintenanceBudget(pool,{},"1",input),FinancialRequestError);
 await assert.rejects(listMaintenanceBudgets(pool,{},{limit:101}),FinancialRequestError);
});
