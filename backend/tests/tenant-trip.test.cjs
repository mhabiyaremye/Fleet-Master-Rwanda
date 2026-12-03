"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {validateTrip,TripError}=require("../src/modules/trips/tenant-trip.service.js");
const plan={vehicle_id:1,driver_membership_id:"1",assignment_id:"2",purpose:"Delivery",origin:"Kigali",destination:"Musanze",departure_date:"2027-01-05",return_date:"2027-01-06",estimated_budget:"150000.25"};
test("trip planning validates canonical identities, dates, text and exact budget",()=>{
 assert.equal(validateTrip(plan).budget,"150000.25");
 for(const patch of [{vehicle_id:0},{driver_membership_id:"01"},{assignment_id:1},{departure_date:"2027-02-30"},{return_date:"2027-01-04"},{estimated_budget:5},{estimated_budget:"1.001"},{purpose:" "},{destination:"x".repeat(201)}])assert.throws(()=>validateTrip({...plan,...patch}),TripError);
});

const {submitTenantTrip,decideTenantTrip,dispatchTenantTrip}=require("../src/modules/trips/tenant-trip.service.js");
test("trip lifecycle validates identities, financial decisions and explicit dispatch readiness",async()=>{
 const pool={connect(){throw Error("Unexpected database connection");}};
 await assert.rejects(submitTenantTrip(pool,{},"01"),TripError);
 for(const input of [{decision:"approved",approved_amount:1,decision_note:"OK"},{decision:"rejected",approved_amount:"1",decision_note:"No"},{decision:"approved",approved_amount:"1",decision_note:" "}])await assert.rejects(decideTenantTrip(pool,{},"1",input),TripError);
 for(const input of [{safety_confirmed:false,readiness_note:"Checked",starting_odometer:1},{safety_confirmed:true,readiness_note:"Checked",starting_odometer:-1}])await assert.rejects(dispatchTenantTrip(pool,{},"1",input),TripError);
});

const {validateExpense,TripExpenseError}=require("../src/modules/trips/trip-expense.service.js");
test("advance and personal-money reimbursement are distinct financial requests",()=>{
 const x={funding_mode:"advance",category:"Lunch",expense_date:"2027-01-05",requested_amount:"5000.00",justification:"Work trip meal",client_request_id:"a26bbd02-4514-4ecb-9ed1-dc212416f508"};
 assert.equal(validateExpense(x).funding_mode,"advance");
 assert.throws(()=>validateExpense({...x,funding_mode:"reimbursement"}),TripExpenseError);
 assert.equal(validateExpense({...x,funding_mode:"reimbursement",evidence_reference:"Receipt-1"}).evidence_reference,"Receipt-1");
 for(const patch of [{requested_amount:5000},{requested_amount:"0"},{funding_mode:"food delivery"},{expense_date:"2027-02-30"}])assert.throws(()=>validateExpense({...x,...patch}),TripExpenseError);
});

const {recordTripExpensePayment,settleTripAdvance}=require("../src/modules/trips/trip-expense.service.js");
test("financial records require explicit confirmation and exact amounts",async()=>{
 const pool={connect(){throw Error("Unexpected connection");}};
 for(const x of [{payment_confirmed:false,amount:"5",payment_reference:"P1"},{payment_confirmed:true,amount:5,payment_reference:"P1"},{payment_confirmed:true,amount:"0",payment_reference:"P1"}])await assert.rejects(recordTripExpensePayment(pool,{},"1","2",x),TripExpenseError);
 await assert.rejects(settleTripAdvance(pool,{},"1","2",{accounted_amount:"4",returned_amount:"1",evidence_reference:"R1",return_reference:"R2",settlement_note:"Returned",return_confirmed:false}),TripExpenseError);
});
