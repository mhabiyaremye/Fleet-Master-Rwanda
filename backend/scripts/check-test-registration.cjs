"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {integrationSuites}=require("./run-integration-tests.cjs");
const {scripts}=require("../package.json");
const directory=path.resolve(__dirname,"..");
const actual=fs.readdirSync(path.join(directory,"tests")).filter(f=>f.endsWith(".test.cjs")).map(f=>"tests/"+f).sort();
const registered=[...scripts["test:unit"].matchAll(/tests\/[\w.-]+\.test\.cjs/g)].map(m=>m[0]).concat(Object.values(integrationSuites).map(s=>s.file)).sort();
if(new Set(registered).size!==registered.length||JSON.stringify(actual)!==JSON.stringify(registered))throw Error("Backend test registration mismatch: "+JSON.stringify({actual,registered}));
const visited=new Set();
function expand(name){if(visited.has(name))return;visited.add(name);for(const match of (scripts[name]||"").matchAll(/npm run ([\w:-]+)/g))expand(match[1]);}
expand("test:all");
for(const suite of Object.keys(integrationSuites)){
 const matching=[...visited].some(name=>scripts[name]?.split(/\s+/).slice(-2).join(" ")==="scripts/run-integration-tests.cjs "+suite);
 if(!matching)throw Error("Mandatory integration suite not reachable: "+suite);
}
if(!visited.has("test:unit"))throw Error("Unit suite not reachable");
console.log("BACKEND_TEST_REGISTRATION_VERIFIED "+actual.length+" files");
