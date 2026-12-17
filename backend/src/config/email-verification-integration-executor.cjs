"use strict";
const {Pool}=require("pg");
const {enabled:registrationEnabled}=require("./invitation-registration-integration-executor.cjs");
const enabled=env=>registrationEnabled(env)&&env.ONB07_VERIFICATION_INTEGRATION==="true";
function createVerificationExecutor(env=process.env){
 if(!enabled(env))throw Error("Disposable verification integration required");
 const pool=new Pool({host:"127.0.0.1",port:Number(env.db_port),database:"fleet_master_assignment_test",user:"fleet_master_email_challenge_consumer",password:"ci_only_email_challenge_consumer",ssl:false,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});
 pool.on("error",()=>console.error("Verification executor connection failed"));
 return pool;
}
module.exports={enabled,createVerificationExecutor};
