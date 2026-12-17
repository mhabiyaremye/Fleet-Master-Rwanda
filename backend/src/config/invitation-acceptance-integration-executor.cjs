"use strict";
const {Pool}=require("pg");
const {enabled:managementEnabled}=require("./invitation-integration-executor.cjs");
const enabled=env=>managementEnabled(env)&&env.ONB05_INTEGRATION==="true";
function createInvitationAcceptanceExecutor(env=process.env){
 if(!enabled(env))throw Error("Disposable invitation acceptance integration required");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_invite_accept_executor",password:"ci_only_invite_accept_executor",ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Invitation acceptance executor connection failed"));
 return pool;
}
module.exports={enabled,createInvitationAcceptanceExecutor};
