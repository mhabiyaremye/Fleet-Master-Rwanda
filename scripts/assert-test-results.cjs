"use strict";
const fs=require("node:fs");
function verifyTestResults(text){
 const totals={tests:0,pass:0,fail:0,cancelled:0,skipped:0,todo:0};
 const lines=text.split(/\r?\n/);
 const groups=[];
 let group=null;
 for(const line of lines){
  const match=line.match(/^(?:#|ℹ) (tests|pass|fail|cancelled|skipped|todo)\s+(\d+)\s*$/);
  if(!match)continue;
  const [,key,count]=match;
  if(key==="tests"){if(group)groups.push(group);group={};}
  if(!group||Object.hasOwn(group,key))throw Error("Invalid test summary");
  group[key]=Number(count);
 }
 if(group)groups.push(group);
 if(!groups.length)throw Error("No test summaries found");
 for(const g of groups){
  if(Object.keys(totals).some(k=>!Object.hasOwn(g,k))||g.tests===0||g.pass!==g.tests||g.fail||g.cancelled||g.skipped||g.todo)throw Error("Incomplete or unsuccessful mandatory suite: "+JSON.stringify(g));
  for(const k of Object.keys(totals))totals[k]+=g[k];
 }
 return {suites:groups.length,...totals};
}
if(require.main===module){
 try{console.log("MANDATORY_REGRESSION_SUMMARY "+JSON.stringify(verifyTestResults(fs.readFileSync(process.argv[2],"utf8"))));}catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={verifyTestResults};
