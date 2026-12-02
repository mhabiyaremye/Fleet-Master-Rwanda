import test from "node:test";
import assert from "node:assert/strict";
import {tripLifecycle} from "../src/features/fleet/trips/trip-lifecycle.js";
test("trip lifecycle describes all distinct operational stages",()=>{assert.deepEqual(tripLifecycle.map(s=>s.id),["authorization","dispatch","execution","completion","reconciliation","history"]);assert.equal(new Set(tripLifecycle.map(s=>s.action)).size,6);});
test("financial decision and reconciliation belong to Finance",()=>{for(const id of ["authorization","reconciliation"])assert.equal(tripLifecycle.find(s=>s.id===id).owner,"Finance Manager");});
test("lifecycle definitions expose no fabricated records or permissions",()=>{for(const stage of tripLifecycle){assert.ok(stage.fields.includes("Trip reference"));assert.equal(Object.hasOwn(stage,"status"),false);assert.equal(Object.hasOwn(stage,"canExecute"),false);}});
