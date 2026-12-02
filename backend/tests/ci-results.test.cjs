"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {verifyTestResults}=require("../../scripts/assert-test-results.cjs");
const summary=(tests=2,pass=2,fail=0,cancelled=0,skipped=0,todo=0)=>"# tests "+tests+"\n# pass "+pass+"\n# fail "+fail+"\n# cancelled "+cancelled+"\n# skipped "+skipped+"\n# todo "+todo+"\n";
test("CI totals aggregate mandatory suites",()=>assert.deepEqual(verifyTestResults(summary()+summary(1,1)),{suites:2,tests:3,pass:3,fail:0,cancelled:0,skipped:0,todo:0}));
test("CI refuses missing, empty, skipped, failed, cancelled or todo suites",()=>{for(const value of ["",summary(0,0),summary(2,1,0,0,1),summary(2,1,1),summary(2,1,0,1),summary(2,1,0,0,0,1),"# tests 1\n# pass 1"])assert.throws(()=>verifyTestResults(value));});

test("CI accepts Node spec reporter summaries as well as TAP",()=>assert.equal(verifyTestResults(summary().replaceAll("# ","ℹ ")).pass,2));
