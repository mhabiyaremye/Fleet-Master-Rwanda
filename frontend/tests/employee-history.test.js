import {test} from "node:test";
import assert from "node:assert/strict";
import {historyPath,parseHistory} from "../src/features/tenant/employee-history.ts";
const org="9007199254740993",target="9007199254740995";
const page=(kind,rows,nextCursor=null)=>({success:true,history:{ok:true,organizationId:org,targetMembershipId:target,kind,rows,nextCursor}});
const event={cursor:"1",source:"lifecycle",actorMembershipId:"9007199254740997",action:"deactivate",previousStatus:"approved",nextStatus:"deactivated",previousRole:"Driver",nextRole:"Driver",revokedSessions:"1",occurredAt:"2026-12-12T12:30:00.000001Z"};
test("historical paths preserve exact bigint identifiers and reject malformed cursors",()=>{
 assert.equal(historyPath(target,"audit","-1",1),"/employees/"+target+"/history/audit?after=-1&limit=1");
 for(const invalid of ["abc","01","1\n","9223372036854775808","-2",0,null])assert.throws(()=>historyPath(target,"audit",invalid));
 assert.throws(()=>historyPath(target,"trips","-1"));assert.throws(()=>historyPath("01","assignments","0"));assert.throws(()=>historyPath(target,"audit","0",101));
});
test("audit page binds tenant target kind order and exact event transition",()=>{
 const result=page("audit",[event],"1");
 assert.deepEqual(parseHistory(result,org,target,"audit","-1",1),{rows:[event],nextCursor:"1"});
 for(const bad of [{...event,actorMembershipId:target},{...event,nextStatus:"approved"},{...event,operationId:"secret"},{...event,cursor:"01"},{...event,source:"decision"}])assert.throws(()=>parseHistory(page("audit",[bad]),org,target,"audit","-1"));
 assert.throws(()=>parseHistory(result,"1",target,"audit","-1",1));
 assert.throws(()=>parseHistory(result,org,"1","audit","-1",1));
 assert.throws(()=>parseHistory(result,org,target,"trips","0",1));
 assert.throws(()=>parseHistory(page("audit",[event,event]),org,target,"audit","-1"));
 assert.throws(()=>parseHistory(page("audit",[event],"2"),org,target,"audit","-1",1));
 assert.throws(()=>parseHistory(page("audit",[event]),org,target,"audit","1"));
});
test("operational history rejects extra and nonterminal records, retains closed or open assignment",()=>{
 const assignment={cursor:"9007199254740997",vehicleId:1,assignedAt:"2026-12-12 12:00:00",unassignedAt:null,reason:null};
 assert.deepEqual(parseHistory(page("assignments",[assignment]),org,target,"assignments","0").rows,[assignment]);
 assert.throws(()=>parseHistory(page("assignments",[{...assignment,driver_employee_id:"global"}]),org,target,"assignments","0"));
 const trip={cursor:"9",vehicleId:1,assignmentId:assignment.cursor,purpose:"Fixture",origin:"A",destination:"B",departureDate:"2026-12-12",returnDate:"2026-12-12",status:"completed"};
 assert.deepEqual(parseHistory(page("trips",[trip]),org,target,"trips","0").rows,[trip]);
 assert.throws(()=>parseHistory(page("trips",[{...trip,status:"planned"}]),org,target,"trips","0"));
 assert.throws(()=>parseHistory(page("trips",[{...trip,cursor:9}]),org,target,"trips","0"));
});
