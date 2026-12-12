"use strict";
const {Pool}=require("pg");
const {integrationAllowed}=require("./membership-integration-executor.js");
function auditIntegrationAllowed(env){
 return integrationAllowed(env)&&env.ADM05B_INTEGRATION==="true";
}
function createAuditIntegrationReader(env=process.env){
 if(!auditIntegrationAllowed(env))throw Error("Audit history requires isolated CI");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",
 user:"fleet_master_audit_reader",password:"ci_only_audit_reader",ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Audit integration connection failed"));
 return pool;
}
module.exports={auditIntegrationAllowed,createAuditIntegrationReader};
