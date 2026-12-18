import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
let vite, AccountOverview, AccountList, AccountConfirmation;
before(async () => {
  vite = await createServer({ configFile: false, plugins: [react()], appType: "custom", logLevel: "error", server: { middlewareMode: true, watch: null, ws: false } });
  ({ AccountOverview, AccountList, AccountConfirmation } = await vite.ssrLoadModule("/src/features/administration/AccountViews.jsx"));
}, { timeout: 30000 });
after(async () => { await vite?.close(); });
const user = { employee_id: "EMP-001", firstname: "Test", lastname: "Employee", email: "test@example.invalid", status: "pending" };
test("unavailable account metrics do not render false zero counts", () => {
  const html = renderToStaticMarkup(createElement(AccountOverview, { accounts: null }));
  assert.equal((html.match(/Not available/g) || []).length, 7);
  const empty = renderToStaticMarkup(createElement(AccountOverview, { accounts: { pending: [], approved: [], deactivated: [], rejected: [] } }));
  assert.equal((empty.match(/>0<\/dd>/g) || []).length, 7);
});
test("pending account controls expose identity and action names", () => {
  const html = renderToStaticMarkup(createElement(AccountList, { status: "pending", users: [user], query: "", role: "all" }));
  assert.ok(html.includes("EMP-001"));
  assert.ok(html.includes(">Approve</span>"));
  assert.ok(html.includes(">Reject</span>"));
  assert.ok(!html.includes(">Deactivate</span>"));
});
test("approval confirmation limits role choices and requires selection", () => {
  const html = renderToStaticMarkup(createElement(AccountConfirmation, { confirmation: { action: "approve", user }, role: "", busy: false }));
  assert.ok(html.includes("Fleet Manager"));
  assert.ok(!html.includes('value="admin"'));
  assert.match(html, /type="submit"[^>]*disabled=""/);
});

test("account directory uses semantic table rows and contextual actions", () => {
 const html=renderToStaticMarkup(createElement(AccountList,{status:"approved",users:[{...user,role:"Fleet Manager",status:"approved"}],query:"",role:"all"}));
 assert.match(html,/<table aria-label="Approved accounts"/);
 assert.match(html,/<th[^>]*scope="col"[^>]*>Employee ID<\/th>/);
 assert.ok(html.includes("test@example.invalid"));
 assert.ok(html.includes(">Details</span>"));
 assert.ok(html.includes(">Deactivate</span>"));
 assert.doesNotMatch(html,/fmr-admin__account-title/);
});
test("hundred accounts render only the first fifteen rows",()=>{
 const users=Array.from({length:100},(_,i)=>({...user,employee_id:"EMP-"+String(i).padStart(3,"0")}));
 const html=renderToStaticMarkup(createElement(AccountList,{status:"pending",users,query:"",role:"all"}));
 assert.equal((html.match(/<tbody[^>]*>[\s\S]*?<\/tbody>/)[0].match(/<tr(?:\s[^>]*)?>/g)||[]).length,15);
 assert.ok(html.includes("1–15 of 100 records"));
 assert.ok(html.includes("Page 1 of 7"));
});

test("delete confirmation is disabled until exact employee ID is supplied",()=>{const props={confirmation:{action:"delete",user},role:"",busy:false};assert.match(renderToStaticMarkup(createElement(AccountConfirmation,props)),/type="submit"[^>]*disabled=""/);assert.doesNotMatch(renderToStaticMarkup(createElement(AccountConfirmation,{...props,deleteConfirmation:user.employee_id})),/type="submit"[^>]*disabled=""/);});

test("account records preserve explicit semantic cells and visible mobile labels",()=>{const html=renderToStaticMarkup(createElement(AccountList,{status:"pending",users:[user],query:"",role:"all"}));assert.match(html,/fmr-data-table--records/);assert.match(html,/role="table"/);assert.match(html,/role="cell" data-column="id"/);assert.match(html,/class="fmr-data-table__field-label" aria-hidden="true">Employee ID/);assert.equal((html.match(/>Approve<\/span>/g)||[]).length,1);});

test("deactivated accounts render Reactivate and Delete before Details in DOM order",()=>{
  const html=renderToStaticMarkup(createElement(AccountList,{status:"deactivated",users:[{...user,status:"deactivated",role:"Finance Manager"}],query:"",role:"all"}));
  assert.match(html,/fmr-admin__row-actions--deactivated/);
  assert.deepEqual([...html.matchAll(/<span class="fmr-button__label">(Reactivate|Delete|Details)<\/span>/g)].map(m=>m[1]),["Reactivate","Delete","Details"]);
});

test("overview derives totals and role counts from records and exposes category shortcuts",()=>{
 const accounts={pending:[user],approved:[{...user,role:"Driver"},{...user,role:"Finance Manager"},{...user,role:"Other"}],deactivated:[],rejected:[]};
 const html=renderToStaticMarkup(createElement(AccountOverview,{accounts,onNavigate:()=>{}}));
 assert.match(html,/<strong data-overview-total="true">4<\/strong>/);
 assert.match(html,/data-account-status="pending"/);
 assert.match(html,/data-account-role="Finance Manager"/);
 assert.deepEqual([...html.matchAll(/fmr-stat-card__value">([^<]+)<\/dd>/g)].map(m=>m[1]),["1","3","0","0","1","0","1"]);
 assert.match(html,/1 approved account has a role outside/);
 for(const label of ["View all employees","Review requests","View approved","View deactivated","View rejected","View drivers","View fleet managers","View finance managers"])assert.ok(html.includes(">"+label+"</span>"));
 assert.doesNotMatch(html,/disabled=""/);
});
test("overview disables shortcuts for unavailable data and loading",()=>{
 for(const props of [{accounts:null},{accounts:{pending:[],approved:[],deactivated:[],rejected:[]},loading:true}]){
  const html=renderToStaticMarkup(createElement(AccountOverview,{...props,onNavigate:()=>{}}));
  assert.equal((html.match(/disabled=""/g)||[]).length,8);
 }
});

test("all employee directory renders status-specific actions for mixed records",()=>{
 const users=[user,{...user,employee_id:"EMP-002",status:"approved",role:"Driver"},{...user,employee_id:"EMP-003",status:"deactivated",role:"Driver"},{...user,employee_id:"EMP-004",status:"rejected"}];
 const html=renderToStaticMarkup(createElement(AccountList,{status:"all",users,query:"",role:"all"}));
 assert.match(html,/<table aria-label="All employees"/);
 assert.match(html,/All statuses/);
 assert.match(html,/4 of 4 accounts/);
 for(const action of ["Approve","Reject","Deactivate","Reactivate","Delete","Details"])assert.ok(html.includes(">"+action+"</span>"));
 assert.equal((html.match(/>Reactivate<\/span>/g)||[]).length,1);
 assert.equal((html.match(/>Deactivate<\/span>/g)||[]).length,1);
});
