"use strict";
const fs=require("node:fs");
const {Pool}=require("pg");
const {buildMigrationConfig}=require("../database/migration-connection.cjs");
const {validateMapping}=require("../database/ownership-mapping.cjs");
const allowed=new Set(["fleet_master_assignment_test","fleet_master_admin_test","fleet_master_restore_test","fleet_master_migration_test"]);
const queries={
 organizations:"SELECT organization_id FROM public.organizations",
 users:"SELECT id, employee_id FROM public.users",
 vehicles:"SELECT vehicle_id, assigned_driver_id FROM public.vehicles",
 assignments:"SELECT vehicle_id, driver_employee_id FROM public.vehicle_assignment_history",
 maintenance:"SELECT vehicle_id FROM public.maintenance_records",
 proposals:"SELECT proposal_id, created_by FROM public.fuel_budget_proposals",
 items:"SELECT proposal_id, vehicle_id FROM public.fuel_budget_items"
};
async function dryRun(client,database,mapping){
 if(!allowed.has(database))throw Error("Target not permitted");
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try{
  const identity=(await client.query("SELECT current_database() AS name, current_setting('transaction_read_only') AS read_only")).rows[0];
  if(identity.name!==database||identity.read_only!=="on")throw Error("Unexpected database or transaction mode");
  const snapshot={};
  for(const [key,sql] of Object.entries(queries))snapshot[key]=(await client.query(sql)).rows;
  return validateMapping(snapshot,mapping);
 }finally{await client.query("ROLLBACK");}
}
async function main(){
 require("../src/config/environment.js");
 const [database,file]=process.argv.slice(2);
 if(!allowed.has(database)||!file||!["localhost","127.0.0.1","::1"].includes(process.env.db_host)||process.env.DATABASE_URL)throw Error("Local test database and mapping file required");
 if(fs.statSync(file).size>10485760)throw Error("Mapping file exceeds 10 MiB");
 const mapping=JSON.parse(fs.readFileSync(file,"utf8"));
 const pool=new Pool(buildMigrationConfig(database));
 try{const client=await pool.connect();try{const report=await dryRun(client,database,mapping);console.log(JSON.stringify(report,null,2));if(!report.valid)process.exitCode=1;}finally{client.release();}}finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error("Mapping validation failed; verify local target, schema and mapping file.");process.exitCode=1;});
module.exports={dryRun};
