"use strict";
// Deliberately no hosted provisioning path. Only the existing loopback CI browser harness.
const {Pool}=require("pg");
function integrationAllowed(env){
 return env.CI==="true"&&env.RUN_TENANT_BROWSER_INTEGRATION==="1"&&env.PRODUCT03D_INTEGRATION==="true"&&env.TENANT_ONLY_MODE==="true"&&
 env.NODE_ENV!=="production"&&!env.DATABASE_URL&&env.db_host==="127.0.0.1"&&(env.DB_HOST??env.db_host)==="127.0.0.1"&&
 env.db_name==="fleet_master_assignment_test"&&env.DB_NAME==="fleet_master_assignment_test"&&env.DB_USER==="fleet_master_runtime"&&
 env.db_user==="fleet_master_ci"&&env.db_password==="ci_only_app_password"&&env.TEST_MEMBERSHIP_EXECUTOR_PASSWORD==="ci_only_membership_executor"&&
 /^\d+$/.test(env.db_port??"")&&(!env.DB_PORT||env.DB_PORT===env.db_port)&&(!env.DB_SSL_MODE||env.DB_SSL_MODE==="disable");
}
function createMembershipIntegrationExecutor(env=process.env){
 if(!integrationAllowed(env))throw Error("Membership decision integration requires isolated CI");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",
 user:"fleet_master_membership_executor",password:env.TEST_MEMBERSHIP_EXECUTOR_PASSWORD,ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Membership integration executor connection failed"));
 return pool;
}
module.exports={integrationAllowed,createMembershipIntegrationExecutor};
