"use strict";
const {Pool}=require("pg");
const {buildMigrationConfig,STAGING_DATABASE}=require("../database/migration-connection.cjs");
const allowed=new Set(["fleet_master_assignment_test","fleet_master_admin_test","fleet_master_restore_test","fleet_master_migration_test",STAGING_DATABASE]);
const local=new Set(["localhost","127.0.0.1","::1"]);
const counts={
 users:"SELECT count(*)::int AS n FROM public.users",
 vehicles:"SELECT count(*)::int AS n FROM public.vehicles",
 assignments:"SELECT count(*)::int AS n FROM public.vehicle_assignment_history",
 maintenance:"SELECT count(*)::int AS n FROM public.maintenance_records",
 fuelProposals:"SELECT count(*)::int AS n FROM public.fuel_budget_proposals",
 fuelItems:"SELECT count(*)::int AS n FROM public.fuel_budget_items",
 sessions:"SELECT count(*)::int AS n FROM public.user_sessions",
 usersWithoutMembership:"SELECT count(*)::int AS n FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM public.organization_memberships m WHERE m.user_id=u.id)",
 usersWithMultipleMemberships:"SELECT count(*)::int AS n FROM (SELECT user_id FROM public.organization_memberships GROUP BY user_id HAVING count(*)>1) s",
 invalidAssignedDriver:"SELECT count(*)::int AS n FROM public.vehicles v LEFT JOIN public.users u ON u.employee_id=v.assigned_driver_id WHERE v.assigned_driver_id IS NOT NULL AND (u.id IS NULL OR u.role IS DISTINCT FROM 'Driver' OR u.status IS DISTINCT FROM 'approved')",
 inconsistentActiveAssignment:"SELECT count(*)::int AS n FROM public.vehicles v LEFT JOIN public.vehicle_assignment_history h ON h.vehicle_id=v.vehicle_id AND h.unassigned_at IS NULL WHERE v.assigned_driver_id IS DISTINCT FROM h.driver_employee_id OR (v.status='in use') IS DISTINCT FROM (h.assignment_id IS NOT NULL)",
 invalidFuelCreator:"SELECT count(*)::int AS n FROM public.fuel_budget_proposals p JOIN public.users u ON u.id=p.created_by WHERE u.role IS DISTINCT FROM 'Fleet Manager' OR u.status IS DISTINCT FROM 'approved'",
};
async function inventory(client,database){
 if(!allowed.has(database))throw Error("Target not permitted");
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{
  const identity=(await client.query("SELECT current_database() AS name, current_setting('transaction_read_only') AS read_only")).rows[0];
  if(identity.name!==database||identity.read_only!=="on")throw Error("Unexpected database or transaction mode");
  const result={};
  for(const [key,sql] of Object.entries(counts))result[key]=(await client.query(sql)).rows[0].n;
  return {counts:result,ownershipVerified:false,vehicleOwnershipUnresolved:result.vehicles,sessionContextUnresolved:result.sessions,requiresReviewedMapping:true};
 }finally{await client.query("ROLLBACK");}
}
async function main(){
 require("../src/config/environment.js");
 const database=process.argv[2];
 if(!allowed.has(database))throw Error("Choose an explicitly allowed test or staging database");
 if(database!==STAGING_DATABASE&&(!local.has(process.env.db_host)||process.env.DATABASE_URL))throw Error("Test inventory requires local explicit database configuration");
 const pool=new Pool(buildMigrationConfig(database));
 try{const client=await pool.connect();try{console.log(JSON.stringify(await inventory(client,database),null,2));}finally{client.release();}}finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error("Ownership inventory failed; verify target, migration 0005 and read permissions.");process.exitCode=1;});
module.exports={inventory};
