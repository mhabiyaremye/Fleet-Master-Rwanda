import {test} from "node:test";
import assert from "node:assert/strict";
import {tenantRequest,tripPayload} from "../src/features/tenant/tenant-client.js";
test("tenant client scopes endpoint and sends authenticated JSON",async()=>{
 const result=await tenantRequest(async(path,options)=>{assert.equal(path,"/api/tenant/trips");assert.equal(options.headers.Authorization,"Bearer synthetic");assert.equal(JSON.parse(options.body).purpose,"Trip");return new Response(JSON.stringify({success:true,trip:{trip_id:"1"}}));},"synthetic","/trips",{method:"POST",body:{purpose:"Trip"}});
 assert.equal(result.trip.trip_id,"1");
 await assert.rejects(tenantRequest(async()=>new Response("",{status:403}),"synthetic","/trips"),/not permitted/);
});
test("trip payload uses recorded assignment rather than caller-supplied driver",()=>{
 const plan={vehicleId:"2",purpose:"Test",origin:"A",destination:"B",departure:"2027-01-01",returnDate:"2027-01-02",budget:"5000",driverId:"999"};
 assert.equal(tripPayload(plan,[{vehicle_id:2,status:"in use",assignment_id:"7",assigned_membership_id:"8"}]).driver_membership_id,"8");
 assert.throws(()=>tripPayload(plan,[{vehicle_id:2,status:"available"}]),/active driver assignment/);
});
