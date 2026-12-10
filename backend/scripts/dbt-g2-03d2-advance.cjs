"use strict";
const assert=require("node:assert/strict");
const {advance,generation,reader}=require("./dbt-g2-03d2-support.cjs");
(async()=>{
 const both=await reader("current");
 assert.equal((await both.readRegistry("1")).credentialGeneration,"11");
 await advance("witness");
 assert.equal((await generation("witness","1")).generation,"12");
 await assert.rejects(both.readRegistry("1"),e=>e.code==="TENANT_ROUTE_DENIED");
 await advance("current");
 assert.equal((await both.readRegistry("1")).credentialGeneration,"12");
})().catch(e=>{console.error(e);process.exitCode=1;});
