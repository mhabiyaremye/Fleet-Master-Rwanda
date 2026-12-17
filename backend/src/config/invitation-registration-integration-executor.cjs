"use strict";
const {Pool}=require("pg");
const {enabled:acceptanceEnabled}=require("./invitation-acceptance-integration-executor.cjs");
const enabled=env=>acceptanceEnabled(env)&&env.ONB06_REGISTRATION_INTEGRATION==="true";
function createRegistrationExecutor(env=process.env){
 if(!enabled(env))throw Error("Disposable invited registration integration required");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_invite_register_executor",password:"ci_only_invite_register_executor",ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Invited registration executor connection failed"));
 return pool;
}
module.exports={enabled,createRegistrationExecutor};
