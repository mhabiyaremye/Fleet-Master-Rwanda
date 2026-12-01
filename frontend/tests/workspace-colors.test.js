import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const tokens = readFileSync(new URL("../src/shared/styles/tokens.css", import.meta.url), "utf8");
const values = Object.fromEntries([...tokens.matchAll(/(--[\w-]+):\s*(#[\da-f]{6});/gi)].map(match => [match[1], match[2]]));
function luminance(hex) {
  return [0,2,4].map(i => parseInt(hex.slice(i+1,i+3),16)/255).map(x => x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
}
function contrast(a,b) {
  const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);
  return (l[0]+.05)/(l[1]+.05);
}
test("workspace interaction color pairs meet 4.5:1 normal text contrast", () => {
  for (const [foreground,background] of [
    ["--fmr-workspace-nav-text","--fmr-color-navigation"],
    ["--fmr-color-on-primary","--fmr-workspace-nav-hover"],
    ["--fmr-color-on-primary","--fmr-workspace-nav-selected"],
    ["--fmr-color-on-primary","--fmr-workspace-nav-selected-hover"],
    ["--fmr-color-on-primary","--fmr-workspace-primary"],
    ["--fmr-color-on-primary","--fmr-workspace-primary-hover"],
    ["--fmr-workspace-selection-text","--fmr-workspace-selection-bg"],
    ["--fmr-workspace-selection-text","--fmr-workspace-hover-bg"],
  ]) assert.ok(contrast(values[foreground],values[background])>=4.5, foreground+" on "+background);
});
test("legacy fleet native button defaults exclude shared navigation and filter selection uses its semantic state",()=>{
  const fleet=readFileSync(new URL("../src/features/fleet/fleet-manager.css",import.meta.url),"utf8");
  assert.ok(fleet.includes("button:where(:not(.fmr-button, .fmr-dashboard__navigation button))"));
  assert.doesNotMatch(fleet,/\.vehicle-filter-button\.active\s*\{/);
  assert.match(fleet,/\.vehicle-filter-button\[aria-pressed="true"\]\s*\{[^}]*background: var\(--fmr-workspace-selection-bg\);[^}]*color: var\(--fmr-workspace-selection-text\);/);
});
