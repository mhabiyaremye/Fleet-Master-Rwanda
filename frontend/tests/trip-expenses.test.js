import test from "node:test";
import assert from "node:assert/strict";
import {tripExpenseCategories,reviewTripExpense} from "../src/features/fleet/trips/trip-expenses.js";
const sample={tripReference:" SAMPLE-1 ",category:"Accommodation",date:"2026-12-02",amount:"25000.50",description:" Overnight stay "};
test("trip expenses cover accommodation and meals and are explicitly unpersisted",()=>{for(const category of ["Accommodation","Breakfast","Lunch","Dinner"]){assert.ok(tripExpenseCategories.includes(category));const r=reviewTripExpense({...sample,category});assert.equal(r.category,category);assert.equal(r.amount,"25000.50");assert.equal(r.tripReference,"SAMPLE-1");assert.equal(r.persisted,false);}});
test("trip expense preview rejects invalid category, reference, date, amount and justification",()=>{for(const patch of [{tripReference:" "},{category:"Invalid"},{date:"2026-02-30"},{amount:"0"},{amount:"-1"},{amount:"1.234"},{description:" "}])assert.equal(reviewTripExpense({...sample,...patch}),null);});
