"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {validateTrip,TripError}=require("../src/modules/trips/tenant-trip.service.js");
const plan={vehicle_id:1,driver_membership_id:"1",assignment_id:"2",purpose:"Delivery",origin:"Kigali",destination:"Musanze",departure_date:"2027-01-05",return_date:"2027-01-06",estimated_budget:"150000.25"};
test("trip planning validates canonical identities, dates, text and exact budget",()=>{
 assert.equal(validateTrip(plan).budget,"150000.25");
 for(const patch of [{vehicle_id:0},{driver_membership_id:"01"},{assignment_id:1},{departure_date:"2027-02-30"},{return_date:"2027-01-04"},{estimated_budget:5},{estimated_budget:"1.001"},{purpose:" "},{destination:"x".repeat(201)}])assert.throws(()=>validateTrip({...plan,...patch}),TripError);
});
