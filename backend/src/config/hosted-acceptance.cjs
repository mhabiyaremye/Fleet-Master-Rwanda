"use strict";
// Hosted acceptance is a distinct, explicitly restricted synthetic-only mode.
// It cannot opt CI fixtures, legacy routes, or customer activation into production.
const HOST="ep-holy-night-bhrvl42h.c-10.eu-central-1.aws.neon.tech";
const DATABASE="fleet_master_acceptance";
const forbidden=["TENANT_INTEGRATION_ENABLED","PRODUCT03D_INTEGRATION","ADM04B_INTEGRATION","ADM05B_INTEGRATION","ONB04_INTEGRATION","ONB05_INTEGRATION","ONB06_REGISTRATION_INTEGRATION","ONB07_VERIFICATION_INTEGRATION","ONB08_RENEWAL_INTEGRATION"];
function acceptanceEnabled(env=process.env){return env.FMR_HOSTED_ACCEPTANCE==="true";}
function assertAcceptanceConfiguration(env=process.env){
 if(!acceptanceEnabled(env))return false;
 const password=env.STAGING_ACCESS_PASSWORD,secret=env.STAGING_ACCESS_SECRET,jwt=env.JWT_SECRET;
 if(env.NODE_ENV!=="production"||env.TENANT_ONLY_MODE!=="true"||env.SERVE_FRONTEND!=="true"||env.STAGING_ACCESS_ENABLED!=="true"||
 env.DB_HOST!==HOST||env.DB_NAME!==DATABASE||env.DB_USER!=="fleet_master_runtime"||env.DB_PORT!=="5432"||env.DB_SSL_MODE!=="verify-full"||
 env.DATABASE_URL||env.CI==="true"||env.RUN_TENANT_BROWSER_INTEGRATION==="1"||env.RUN_PRODUCT03C_INTEGRATION==="1"||
 Object.keys(env).some(k=>/^(?:ONB|ADM|PRODUCT|DBT|RUN_).*INTEGRATION/.test(k)&&!["false","0",""].includes(env[k]))||
 forbidden.some(k=>env[k]==="true")||!env.DB_PASSWORD||!password||password.length<24||!secret||secret.length<32||!jwt||jwt.length<32||new Set([password,secret,jwt,env.DB_PASSWORD]).size!==4)throw Error("Invalid hosted acceptance configuration");
 return true;
}
function acceptanceRouteAllowed(method,path){
 return (method==="POST"&&["/auth/login","/auth/logout"].includes(path))||
 (method==="GET"&&(["/auth/me","/employees","/employees/summary"].includes(path)||/^\/employees\/[1-9]\d{0,18}$/.test(path)));
}
function acceptanceRouteGuard(req,res,next){
 if(!acceptanceRouteAllowed(req.method,req.path))return res.status(404).json({success:false,code:"NOT_FOUND"});
 next();
}
module.exports={acceptanceEnabled,assertAcceptanceConfiguration,acceptanceRouteAllowed,acceptanceRouteGuard};
