"use strict";
const {Pool}=require("pg");
const {integrationAllowed}=require("./membership-integration-executor.js");
const enabled=env=>integrationAllowed(env)&&env.ONB04_INTEGRATION==="true";
function createInvitationExecutor(env=process.env){
 if(!enabled(env))throw Error("Disposable invitation integration required");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_invitation_executor",password:"ci_only_invitation_executor",ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Invitation executor connection failed"));
 return pool;
}
module.exports={enabled,createInvitationExecutor};
