"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {assertAcceptanceConfiguration,acceptanceRouteAllowed}=require("../src/config/hosted-acceptance.cjs");
const valid={FMR_HOSTED_ACCEPTANCE:"true",NODE_ENV:"production",TENANT_ONLY_MODE:"true",SERVE_FRONTEND:"true",STAGING_ACCESS_ENABLED:"true",DB_HOST:"ep-holy-night-bhrvl42h.c-10.eu-central-1.aws.neon.tech",DB_NAME:"fleet_master_acceptance",DB_USER:"fleet_master_runtime",DB_PORT:"5432",DB_SSL_MODE:"verify-full",DB_PASSWORD:"synthetic-runtime-test-secret",STAGING_ACCESS_PASSWORD:"test-staging-password-long-enough",STAGING_ACCESS_SECRET:"test-staging-signing-secret-long-enough",JWT_SECRET:"test-jwt-signing-secret-long-enough"};
test("hosted acceptance is explicitly bound to restricted synthetic database",()=>{
 assert.equal(assertAcceptanceConfiguration(valid),true);assert.equal(assertAcceptanceConfiguration({}),false);
 for(const changes of [{DB_NAME:"fleet_master_staging"},{DB_HOST:"localhost"},{DB_USER:"fmr_acceptance_owner"},{NODE_ENV:"test"},{DB_SSL_MODE:"disable"},{STAGING_ACCESS_ENABLED:"false"},{TENANT_ONLY_MODE:"false"},{DATABASE_URL:"postgres://invalid"},{CI:"true"},{PRODUCT03D_INTEGRATION:"true"},{ONB08_RENEWAL_INTEGRATION:"true"},{RUN_PRODUCT03C_INTEGRATION:"1"},{JWT_SECRET:valid.STAGING_ACCESS_SECRET}]){
 assert.throws(()=>assertAcceptanceConfiguration({...valid,...changes}),/Invalid hosted acceptance configuration/);
 }
});
test("acceptance HTTP allowlist exposes only admin directory and authentication",()=>{
 for(const [method,path] of [["POST","/auth/login"],["POST","/auth/logout"],["GET","/auth/me"],["GET","/employees"],["GET","/employees/summary"],["GET","/employees/12"]])assert.equal(acceptanceRouteAllowed(method,path),true);
 for(const [method,path] of [["POST","/employees/1/decision"],["POST","/employees/1/lifecycle"],["GET","/vehicles"],["GET","/invitations"],["POST","/onboarding/registration"],["GET","/employees/1/history/audit"],["GET","/employees/01"],["POST","/employees"],["GET","/auth/logout"]])assert.equal(acceptanceRouteAllowed(method,path),false);
});
