"use strict";
const express=require("express");
const {enabled}=require("../../config/email-verification-integration-executor.cjs");
const {consumeEmailChallenge}=require("./tenant-email-challenge.cjs");
const router=express.Router();
let active=0,windowStarted=0,attempts=0;
router.use((req,res,next)=>{
 res.set("Cache-Control","no-store");
 if(!enabled(process.env)||!req.app.locals.emailVerificationExecutor||!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress))return res.status(404).json({success:false,code:"NOT_FOUND"});
 if(Object.keys(req.query).length)return res.status(400).json({success:false,code:"INVALID_VERIFICATION"});
 const origin=req.get("origin");
 if(origin&&origin!=="http://127.0.0.1:"+req.socket.localPort)return res.status(403).json({success:false,code:"EMAIL_CHALLENGE_DENIED"});
 next();
});
router.get("/",(req,res)=>res.json({success:true,available:true}));
router.post("/",async(req,res)=>{
 if(!req.is("application/json"))return res.status(400).json({success:false,code:"INVALID_VERIFICATION"});
 if(active>=2)return res.status(429).set("Retry-After","5").json({success:false,code:"VERIFICATION_BUSY"});
 const now=Date.now();if(now-windowStarted>=60000){windowStarted=now;attempts=0;}
 if(attempts>=20)return res.status(429).set("Retry-After","60").json({success:false,code:"VERIFICATION_BUSY"});
 attempts++;active++;
 try{
  const result=await consumeEmailChallenge(req.app.locals.emailVerificationExecutor,req.body);
  if(!result.ok)return res.status(403).json({success:false,code:"EMAIL_CHALLENGE_DENIED"});
  return res.json({success:true,verification:result});
 }catch{return res.status(503).json({success:false,code:"VERIFICATION_OUTCOME_UNCONFIRMED"});}
 finally{active--;}
});
module.exports=router;
