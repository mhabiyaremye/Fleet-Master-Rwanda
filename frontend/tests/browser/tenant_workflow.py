"""Real browser -> Express -> PostgreSQL. Synthetic fixtures only; no mocked APIs."""
import base64
import json
import os
import pathlib
import shutil
import socket
import subprocess
import urllib.request
from responsive import until, assert_workspace_design, capture_record_preview, assert_action_breakpoint, assert_admin_scroll, assert_admin_mobile_scroll

def run():
    fixture=json.loads(os.environ["FMR_BROWSER_FIXTURE"])
    origin=fixture["origin"]
    assert origin.startswith("http://127.0.0.1:")
    driver=shutil.which("chromedriver")
    if not driver and os.environ.get("CHROMEWEBDRIVER"):
        p=pathlib.Path(os.environ["CHROMEWEBDRIVER"])
        driver=str(p/"chromedriver" if p.is_dir() else p)
    chrome=shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    assert driver and chrome
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    process=subprocess.Popen([driver,f"--port={port}","--allowed-ips=127.0.0.1"],stdout=subprocess.DEVNULL)
    session=None
    def request(method,path,data=None,timeout=20):
        req=urllib.request.Request(f"http://127.0.0.1:{port}"+path,data=None if data is None else json.dumps(data).encode(),headers={"Content-Type":"application/json"},method=method)
        with urllib.request.urlopen(req,timeout=timeout) as response:
            return json.load(response)["value"]
    try:
        until(lambda:request("GET","/status").get("ready"),"ChromeDriver ready")
        session=request("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"chrome","goog:chromeOptions":{"binary":chrome,"args":["--headless=new","--no-sandbox","--disable-dev-shm-usage","--window-size=1440,1000"]}}}},timeout=60)["sessionId"]
        def command(path,data):
            return request("POST","/session/"+session+path,data)
        def js(script,*args):
            return command("/execute/sync",{"script":script,"args":list(args)})
        def cdp(cmd,params):
            return command("/goog/cdp/execute",{"cmd":cmd,"params":params})
        def viewport(w,h,mobile):
            cdp("Emulation.setDeviceMetricsOverride",{"width":w,"height":h,"deviceScaleFactor":1,"mobile":mobile,"screenWidth":w,"screenHeight":h})
            cdp("Emulation.setEmulatedMedia",{"features":[{"name":"prefers-reduced-motion","value":"reduce"}]})
        def wait(fn,label):
            until(fn,label,timeout=25)
        def click(label):
            wait(lambda:js("const e=[...document.querySelectorAll('button')].find(e=>!e.disabled&&e.textContent.trim()===arguments[0]);if(!e)return false;e.click();return true",label),"enabled button "+label)
        def fill(name,value):
            assert js("""const e=document.querySelector('[name="'+arguments[0]+'"]');if(!e)return false;
            if(e.type==='checkbox'){if(e.checked!==arguments[1])e.click();return true;}
            const proto=e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto,'value').set.call(e,arguments[1]);
            e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;""",name,value),name
        def text_present(value):
            wait(lambda:js("return document.body.innerText.includes(arguments[0])",value),"visible "+value)
        def field(name):
            wait(lambda:js("return !!document.querySelector('[name=\"'+arguments[0]+'\"]')",name),"field "+name)
        def login(who):
            command("/url",{"url":origin+"/login"})
            field("organizationId")
            fill("organizationId",fixture[who]["organizationId"])
            fill("email",fixture[who]["email"])
            fill("password",fixture["password"])
            click("Sign in")
            text_present("Tenant integration environment")
            text_present("Organization "+fixture[who]["organizationId"])
        def logout():
            click("Log out")
            field("organizationId")
        def open_menu():
            # HTMLElement.click() alone does not focus the invoker. Exercise
            # keyboard activation and verify the actual focus precondition.
            wait(lambda:js("const e=document.querySelector('.fmr-dashboard__menu-toggle');if(!e||e.disabled)return false;e.focus();return document.activeElement===e;"),"tenant menu trigger focused")
            element=command("/element",{"using":"css selector","value":".fmr-dashboard__menu-toggle"})
            element_id=element["element-6066-11e4-a52e-4f735466cecf"]
            command("/element/"+element_id+"/value",{"text":"\ue007"})
            wait(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"tenant drawer open")
            assert js("return document.querySelector('.fmr-workspace-drawer').contains(document.activeElement)"),"focus inside modal drawer"
        def nav(label):
            compact=js("return matchMedia('(max-width:1023px)').matches")
            wait(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle')===arguments[0] && !!document.querySelector('.fmr-dashboard__sidebar-toggle')!==arguments[0]",compact),"navigation matches current viewport")
            if compact and not js("return !!document.querySelector('.fmr-workspace-drawer[open]')"):
                open_menu()
            wait(lambda:js("const scope=arguments[1]?document.querySelector('.fmr-workspace-drawer[open]'):document.querySelector('.fmr-dashboard__sidebar');const e=scope&&[...scope.querySelectorAll('.fmr-dashboard__navigation button')].find(b=>!b.disabled&&b.textContent.trim()===arguments[0]);if(!e)return false;e.click();return true",label,compact),"enabled navigation button "+label)
        login("fleet")
        nav("Add Vehicle")
        field("plate_number")
        for n,v in {"plate_number":fixture["plate"],"make":"Toyota","model":"Test","year":"2022","current_odometer":"0"}.items():fill(n,v)
        click("Register vehicle")
        text_present("Operation recorded.")
        nav("Vehicles")
        text_present(fixture["plate"])
        field("membershipId")
        fill("membershipId",fixture["driver"]["membershipId"])
        click("Assign vehicle")
        text_present("Operation recorded.")
        nav("Trips")
        field("vehicleId")
        wait(lambda:js("return document.querySelector('[name=vehicleId]').options.length===2"),"assigned vehicle option")
        js("const e=document.querySelector('[name=vehicleId]');e.value=e.options[1].value;e.dispatchEvent(new Event('change',{bubbles:true}));")
        for n,v in {"purpose":fixture["purpose"],"origin":"Kigali","destination":"Musanze","departure":fixture["today"],"returnDate":fixture["today"],"budget":"20000"}.items():fill(n,v)
        click("Save trip plan")
        text_present(fixture["purpose"])
        click("Submit for financial approval")
        text_present("Operation recorded.")
        logout()
        login("finance")
        nav("Trip budgets")
        text_present(fixture["purpose"])
        field("note")
        fill("note","Synthetic approval")
        click("Record trip decision")
        text_present("Operation recorded.")
        logout()
        login("fleet")
        nav("Trips")
        field("odometer")
        fill("odometer","0");fill("note","Synthetic readiness");fill("safety",True)
        click("Authorize dispatch")
        text_present("Operation recorded.")
        logout()
        login("driver")
        nav("My trips")
        click("Confirm departure")
        text_present("Operation recorded.")
        click("View trip expenses")
        field("category")
        # Funding arrangement is a controlled select without a name.
        assert js("""const e=[...document.querySelectorAll('select')].find(e=>[...e.options].some(o=>o.value==='reimbursement'));if(!e)return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'reimbursement');e.dispatchEvent(new Event('change',{bubbles:true}));return true;""")
        for n,v in {"category":"Lunch","date":fixture["today"],"amount":"5000","note":"Synthetic personal cash meal","evidence":fixture["receipt"]}.items():fill(n,v)
        click("Submit expense request")
        text_present("Synthetic personal cash meal")
        logout()
        login("fleet")
        nav("Trips")
        click("View trip expenses")
        field("note");fill("note","Work-related")
        click("Record Fleet review")
        text_present("Operation recorded.")
        logout()
        login("finance")
        nav("Trip budgets")
        click("View trip expenses")
        field("note");fill("note","Approved expense")
        click("Record financial decision")
        text_present("Operation recorded.")
        field("reference");fill("reference",fixture["payment"]);fill("confirmed",True)
        click("Record completed external payment")
        text_present("Payment recorded.")
        logout()
        login("driver")
        nav("My trips")
        field("odometer");fill("odometer","20");fill("note","Returned")
        click("Report return")
        text_present("Operation recorded.")
        logout()
        login("fleet")
        nav("Trips")
        field("note");fill("note","Return verified")
        click("Complete trip")
        text_present("Operation recorded.")
        wait(lambda:js("return [...document.querySelectorAll('.fmr-card p')].some(e=>e.textContent.includes('· completed'))"),"completed trip")
        logout()
        login("foreign")
        nav("Vehicles")
        text_present("No records returned.")
        assert not js("return document.body.innerText.includes(arguments[0])",fixture["plate"])
        nav("Trips")
        text_present("No records returned.")
        assert not js("return document.body.innerText.includes(arguments[0])",fixture["purpose"])
        logout()

        # ADM-03: overview is the initial tenant admin section, with actual
        # counts across the full register (including more than one page).
        def expect_counts(total,pending,approved,deactivated,rejected):
            expected={"total":str(total),"pending":str(pending),"approved":str(approved),"deactivated":str(deactivated),"rejected":str(rejected)}
            wait(lambda:js("return Object.fromEntries([...document.querySelectorAll('[data-membership-count]')].map(e=>[e.dataset.membershipCount,e.textContent]))")==expected,"fresh membership counts "+str(expected))
        def category_has(label,value):
            return js("return [...document.querySelectorAll('table[aria-label=\\\"'+arguments[0]+'\\\"] tbody tr')].some(r=>r.innerText.includes(arguments[1]))",label,value)
        login("admin")
        expect_counts(24,3,20,1,0)
        text_present("Manage test invitations")
        click("Manage test invitations")
        field("invitationEmail")
        fill("invitationEmail","browser-invite@example.invalid")
        fill("invitationEmployeeId","browser-invitation")
        fill("invitationRole","Driver")
        click("Create test invitation")
        text_present("browser-invitation")
        text_present("Not queued")
        assert js("return !!document.querySelector('[data-invitation-delivery-status=not_queued]')")
        click("Revoke invitation")
        click("Confirm revocation")
        wait(lambda:js("return [...document.querySelectorAll(\'[data-invitation-status]\')].some(e=>e.textContent===\'revoked\')"),"invitation revoked")
        click("Renew test invitation")
        click("Confirm renewal")
        text_present("Replacement invitation queued. No email was sent.")
        text_present("Queued — not sent")
        text_present("Replacement invitation")
        click("Close invitation management")
        click("View approved memberships")
        wait(lambda:category_has("Approved memberships","directory-01"),"approved first page")
        assert not category_has("Approved memberships","pending-approval")
        click("Next employees")
        wait(lambda:category_has("Approved memberships","directory-16"),"approved second page")
        fill("employeeSearch","directory-16")
        click("Search employees")
        wait(lambda:category_has("Approved memberships","directory-16") and not category_has("Approved memberships","directory-15"),"approved literal search")
        text_present("Employee page 1")
        nav("Pending applications")
        wait(lambda:category_has("Pending applications","pending-approval"),"pending category resets search and cursor")
        assert not category_has("Pending applications","directory-16")
        assert js("return document.querySelector('[name=employeeSearch]').value")==""
        nav("Deactivated memberships")
        wait(lambda:category_has("Deactivated memberships","inactive-employee"),"deactivated category")
        nav("Rejected applications")
        text_present("No records returned.")
        nav("Overview")
        expect_counts(24,3,20,1,0)
        click("Refresh records")
        expect_counts(24,3,20,1,0)
        click("View employees")
        field("employeeSearch")

        # Product-01: authenticated directory and server paging.
        def register_has(value):
            return js("return [...document.querySelectorAll('table[aria-label=Employees] tbody tr')].some(r=>r.innerText.includes(arguments[0]))",value)
        wait(lambda:register_has("directory-01"),"first employee page")
        assert not register_has("directory-16")
        click("Next employees")
        wait(lambda:register_has("directory-16"),"second server employee page")
        assert not register_has("directory-01")
        def view_employee(employee_id):
            wait(lambda:js("const b=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')==='View employee '+arguments[0]&&!e.disabled);if(!b)return false;b.click();return true",employee_id),"view employee "+employee_id)
            text_present("Employee details")
            wait(lambda:js("return [...document.querySelectorAll('.fmr-record-facts dd')].some(e=>e.textContent===arguments[0])",employee_id),"employee details loaded")
        def check_details():
            facts=js("return Object.fromEntries([...document.querySelectorAll('.fmr-record-facts div')].map(e=>[e.querySelector('dt').textContent,e.querySelector('dd').textContent]))")
            assert facts=={"Employee name":"Synthetic Directory Search Long Name For Wrapping","Employee ID":"directory-16","Organizational role":"Finance Manager","Membership status":"approved","Account status":"approved"},facts
        def detail_http(id):
            return command("/execute/async",{"script":"const id=arguments[0],done=arguments[arguments.length-1];fetch('/api/tenant/employees/'+id,{headers:{Authorization:'Bearer '+sessionStorage.getItem('token')},cache:'no-store'}).then(async r=>{const body=await r.json();done({status:r.status,hasEmployee:Object.hasOwn(body,'employee')});}).catch(()=>done({status:0,hasEmployee:false}));","args":[id]})
        view_employee("directory-16")
        check_details()
        assert not js("return !!document.querySelector('[name=employeeSearch]')")
        click("Back to employees")
        wait(lambda:register_has("directory-16"),"detail back preserves second page")
        text_present("Employee page 2")
        assert not register_has("directory-01")
        click("Previous employees")
        wait(lambda:register_has("directory-01"),"previous server employee page")
        fill("employeeSearch","DIRECTORY-16")
        click("Search employees")
        wait(lambda:register_has("directory-16") and not register_has("directory-01"),"literal case-insensitive remote search")
        fill("employeeSearch","synthetic DIRECTORY SEARCH long name")
        click("Search employees")
        wait(lambda:register_has("directory-16") and not register_has("directory-01"),"full name search")
        view_employee("directory-16")
        check_details()
        click("Back to employees")
        wait(lambda:register_has("directory-16"),"detail back preserves search")
        assert js("return document.querySelector('[name=employeeSearch]').value")=="synthetic DIRECTORY SEARCH long name"
        assert not register_has("directory-01")
        assert detail_http(fixture["foreignAdmin"]["membershipId"])=={"status":404,"hasEmployee":False}
        fill("employeeSearch","peer-admin")
        click("Search employees")
        text_present("No records returned.")
        click("Clear search")
        wait(lambda:register_has("directory-01"),"clear search restores first page")
        field("employeePageSize")
        fill("employeePageSize","30")
        wait(lambda:js("return document.querySelectorAll('table[aria-label=Employees] tbody tr').length===24"),"server page size renders all 24 records")
        text_present("Employee page 1 · 24 records")
        fill("employeeRoleFilter","Finance Manager")
        wait(lambda:register_has("directory-16") and js("return [...document.querySelectorAll('table[aria-label=Employees] tbody tr td[data-column=role] .fmr-data-table__field-value')].every(e=>e.textContent==='Finance Manager')"),"server role filter")
        fill("employeeSearch","directory-16")
        click("Search employees")
        wait(lambda:register_has("directory-16") and js("return document.querySelectorAll('table[aria-label=Employees] tbody tr').length===1"),"combined role and name filter")
        view_employee("directory-16")
        click("Back to employees")
        wait(lambda:register_has("directory-16"),"filtered detail back")
        assert js("return document.querySelector('[name=employeeRoleFilter]').value==='Finance Manager' && document.querySelector('[name=employeePageSize]').value==='30'")
        click("Clear search")
        wait(lambda:register_has("directory-16") and js("return document.querySelector(\'[name=employeeSearch]\').value===\'\'"),"clear search retains role")
        assert js("return document.querySelector('[name=employeeRoleFilter]').value==='Finance Manager'")
        fill("employeeRoleFilter","")
        wait(lambda:js("return document.querySelectorAll('table[aria-label=Employees] tbody tr').length===24"),"all roles restores full page")
        fill("employeePageSize","15")
        wait(lambda:js("return document.querySelectorAll('table[aria-label=Employees] tbody tr').length===15"),"restore standard page")
        print("ADMIN_DIRECTORY_FILTERS_BROWSER_PASSED",flush=True)
        logout()
        login("foreignAdmin")
        expect_counts(3,1,2,0,0)
        nav("Employees")
        field("employeeSearch")
        fill("employeeSearch","directory-16")
        click("Search employees")
        text_present("No records returned.")
        assert not register_has("directory-16")
        assert detail_http(fixture["directoryTarget"]["membershipId"])=={"status":404,"hasEmployee":False}
        logout()
        print("PRODUCT01_EMPLOYEE_BROWSER_PASSED",flush=True)
        login("fleet")
        nav("Drivers")
        text_present("driver")
        assert not js("return [...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||'').startsWith('View employee '))")
        assert detail_http(fixture["driver"]["membershipId"])=={"status":403,"hasEmployee":False}
        logout()
        print("PRODUCT02_EMPLOYEE_BROWSER_PASSED",flush=True)

        # PRODUCT-03D: real administrator confirmations -> HTTP -> actual schema.
        login("admin")
        expect_counts(24,3,20,1,0)
        nav("Employees")
        def find_pending(employee_id):
            field("employeeSearch")
            fill("employeeSearch",employee_id)
            click("Search employees")
            wait(lambda:register_has(employee_id),"pending employee "+employee_id)
            view_employee(employee_id)
        def membership_status(expected):
            wait(lambda:js("return [...document.querySelectorAll('.fmr-record-facts div')].some(e=>e.querySelector('dt').textContent==='Membership status'&&e.querySelector('dd').textContent===arguments[0])",expected),"membership status "+expected)
        find_pending("pending-approval")
        membership_status("pending")
        assert js("return [...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Approve employee').disabled")
        fill("membershipDecisionRole","Driver")
        click("Approve employee")
        text_present("Confirm employee approval")
        assert js("return !!document.querySelector('dialog[open]')")
        click("Cancel decision")
        membership_status("pending")
        click("Approve employee")
        js("""window.__fmrOriginalFetch=window.fetch;window.__fmrDecisionPosts=0;window.fetch=(input,options)=>{if(String(input).endsWith('/decision')&&options?.method==='POST')window.__fmrDecisionPosts++;return window.__fmrOriginalFetch(input,options)};""")
        # Two synchronous click attempts must dispatch only one network request.
        assert js("""const b=[...document.querySelectorAll('dialog button')].find(e=>e.textContent.trim()==='Confirm approval');if(!b)return false;b.click();b.click();return true;""")
        membership_status("approved")
        assert js("return window.__fmrDecisionPosts") == 1
        js("window.fetch=window.__fmrOriginalFetch;delete window.__fmrOriginalFetch;delete window.__fmrDecisionPosts")
        text_present("Membership decision recorded.")
        assert not js("return [...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Approve employee')")
        click("Back to employees")
        find_pending("pending-rejection")
        click("Reject employee")
        text_present("Confirm employee rejection")
        click("Confirm rejection")
        membership_status("rejected")
        text_present("Membership decision recorded.")
        click("Back to employees")
        find_pending("pending-unknown")
        # Browser-only simulated transport failure before dispatch: conservative replay block.
        # No actual network interruption or unknown database commit is claimed.
        js("""window.__fmrOriginalFetch=window.fetch;window.fetch=(input,options)=>{if(String(input).endsWith('/decision')&&options?.method==='POST')return Promise.reject(new Error('synthetic transport failure'));return window.__fmrOriginalFetch(input,options)};""")
        click("Reject employee")
        click("Confirm rejection")
        text_present("Decision outcome unconfirmed.")
        membership_status("pending")
        js("window.fetch=window.__fmrOriginalFetch;delete window.__fmrOriginalFetch")
        click("Refresh records")
        membership_status("pending")
        text_present("Decision outcome unconfirmed.")
        assert not js("return [...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Reject employee')")
        # Reload/reselect preserves the same-tab replay marker.
        command("/url",{"url":origin+"/admin"})
        expect_counts(24,1,21,1,1)
        nav("Employees")
        find_pending("pending-unknown")
        membership_status("pending")
        text_present("Decision outcome unconfirmed.")
        assert not js("return [...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Reject employee')")
        nav("Overview")
        expect_counts(24,1,21,1,1)
        click("View rejected applications")
        wait(lambda:category_has("Rejected applications","pending-rejection"),"rejected category after decision")
        print("ADM03_OVERVIEW_BROWSER_PASSED",flush=True)
        print("PRODUCT03D_MEMBERSHIP_BROWSER_PASSED",flush=True)

        # Real lifecycle POST commits, but the browser deliberately discards its
        # successful response. Durable event readback, never a second POST.
        nav("Employees")
        find_pending("directory-16")
        membership_status("approved")
        click("Deactivate employee")
        text_present("Confirm employee deactivation")
        click("Cancel lifecycle change")
        membership_status("approved")
        click("Deactivate employee")
        js("""window.__fmrOriginalFetch=window.fetch;window.__fmrLifecyclePosts=0;window.fetch=async(input,options)=>{if(String(input).endsWith('/lifecycle')&&options?.method==='POST'){window.__fmrLifecyclePosts++;const response=await window.__fmrOriginalFetch(input,options);if(!response.ok)return response;throw Error('synthetic lost committed response');}return window.__fmrOriginalFetch(input,options)};""")
        assert js("""const b=[...document.querySelectorAll('dialog button')].find(e=>e.textContent.trim()==='Confirm deactivation');if(!b)return false;b.click();b.click();return true;""")
        text_present("Lifecycle outcome unconfirmed.")
        membership_status("deactivated")
        assert js("return window.__fmrLifecyclePosts")==1
        assert not js("return [...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Reactivate employee')")
        js("window.fetch=window.__fmrOriginalFetch;delete window.__fmrOriginalFetch")
        nav("Overview")
        expect_counts(24,1,20,2,1)
        command("/url",{"url":origin+"/admin"})
        expect_counts(24,1,20,2,1)
        nav("Deactivated memberships")
        wait(lambda:category_has("Deactivated memberships","directory-16"),"deactivated membership category")
        view_employee("directory-16")
        membership_status("deactivated")
        text_present("Lifecycle outcome unconfirmed.")
        js("""window.__fmrOriginalFetch=window.fetch;window.__fmrLifecyclePosts=0;window.fetch=(input,options)=>{if(String(input).endsWith('/lifecycle')&&options?.method==='POST')window.__fmrLifecyclePosts++;return window.__fmrOriginalFetch(input,options)};""")
        click("Reconcile lifecycle operation")
        text_present("Lifecycle operation reconciled.")
        membership_status("deactivated")
        assert js("return window.__fmrLifecyclePosts")==0
        click("Reactivate employee")
        text_present("Confirm employee reactivation")
        click("Confirm reactivation")
        membership_status("approved")
        text_present("Membership lifecycle recorded.")
        assert js("return window.__fmrLifecyclePosts")==1
        js("window.fetch=window.__fmrOriginalFetch;delete window.__fmrOriginalFetch;delete window.__fmrLifecyclePosts")
        nav("Overview")
        expect_counts(24,1,21,1,1)
        click("View approved memberships")
        field("employeeSearch");fill("employeeSearch","directory-16");click("Search employees")
        wait(lambda:category_has("Approved memberships","directory-16"),"reactivated membership category")
        view_employee("directory-16")
        membership_status("approved")
        logout()
        print("ADM04B_LIFECYCLE_BROWSER_PASSED",flush=True)

        # ADM-05B: actual completed trip and vehicle custody survive suspension.
        login("fleet")
        nav("Vehicles")
        click("Unassign vehicle")
        text_present("Operation recorded.")
        logout()
        login("admin")
        nav("Employees")
        find_pending("driver")
        membership_status("approved")
        click("Deactivate employee")
        click("Confirm deactivation")
        membership_status("deactivated")
        text_present("Membership lifecycle recorded.")
        def history(kind,label):
            click(label)
            wait(lambda:js("const e=document.querySelector('[data-history-kind]');return e?.dataset.historyKind===arguments[0]&&!!e.querySelector('[data-history-cursor]')",kind),"history "+kind)
        history("assignments","Assignment history")
        assert js("return document.querySelector('[data-history-kind]').innerText.includes('Unassigned:')&&!document.querySelector('[data-history-kind]').innerText.includes('Open assignment')")
        history("trips","Trip history")
        text_present(fixture["purpose"])
        assert js("return document.querySelector('[data-history-kind]').innerText.includes('completed')")
        history("audit","Membership audit history")
        text_present("Membership deactivated")
        text_present("Administrator membership #"+fixture["admin"]["membershipId"])
        assert not js("return !!document.querySelector('[data-history-kind] form')")
        viewport(390,844,True)
        assert js("return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1 && [...document.querySelectorAll('[data-history-kind] button')].every(e=>e.getBoundingClientRect().right<=document.documentElement.clientWidth+1)")
        viewport(1440,900,False)
        logout()
        login("fleet")
        denied=command("/execute/async",{"script":"""const driver=arguments[0],plate=arguments[1],done=arguments[arguments.length-1];const headers={Authorization:'Bearer '+sessionStorage.getItem('token')};(async()=>{const d=await fetch('/api/tenant/drivers?limit=100',{headers}).then(r=>r.json());const v=await fetch('/api/tenant/vehicles?limit=100',{headers}).then(r=>r.json());const vehicle=v.vehicles.find(x=>x.plate_number===plate);const res=await fetch('/api/tenant/vehicles/'+vehicle.vehicle_id+'/assignment',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({membershipId:driver})});done({listed:d.employees.some(x=>x.membership_id===driver),status:res.status});})().catch(()=>done({error:true}));""","args":[fixture["driver"]["membershipId"],fixture["plate"]]})
        assert denied=={"listed":False,"status":404},denied
        logout()
        login("admin")
        nav("Deactivated memberships")
        wait(lambda:category_has("Deactivated memberships","driver"),"suspended driver category")
        view_employee("driver")
        membership_status("deactivated")
        click("Reactivate employee")
        click("Confirm reactivation")
        membership_status("approved")
        text_present("Membership lifecycle recorded.")
        history("audit","Membership audit history")
        text_present("Membership reactivated")
        # Real two-page HTTP data, exact cursor, and recovery from a discarded
        # successful GET response. Never fabricate historical event data.
        fill("historyPageSize","1")
        def history_page(number,cursor):
            wait(lambda:js("const e=document.querySelector('[data-history-kind]');return e?.dataset.historyKind==='audit'&&e.innerText.includes('History page '+arguments[0])&&[...e.querySelectorAll('[data-history-cursor]')].map(x=>x.dataset.historyCursor).join(',')===arguments[1]",str(number),cursor),"history page "+str(number)+" cursor "+cursor)
        history_page(1,"1")
        assert js("return [...document.querySelectorAll('[data-history-kind] button')].find(b=>b.textContent.trim()==='Previous history page').disabled")
        js("""window.__fmrHistoryFetch=window.fetch;window.__fmrFailHistory=true;window.__fmrHistoryFailures=0;window.fetch=async(input,options)=>{const response=await window.__fmrHistoryFetch(input,options);const url=new URL(typeof input==='string'?input:input.url,location.origin);if(window.__fmrFailHistory&&url.pathname.endsWith('/history/audit')&&url.searchParams.get('after')==='1'&&response.ok){window.__fmrHistoryFailures++;return new Response(JSON.stringify({success:false,code:'HISTORY_UNAVAILABLE'}),{status:503,headers:{'Content-Type':'application/json'}});}return response;};""")
        click("Next history page")
        text_present("Historical records unavailable.")
        assert js("return !document.querySelector('[data-history-kind] [data-history-cursor]')&&window.__fmrHistoryFailures===1")
        click("Previous history page")
        history_page(1,"1")
        click("Next history page")
        text_present("Historical records unavailable.")
        assert js("return window.__fmrHistoryFailures===2")
        js("window.__fmrFailHistory=false")
        click("Refresh history")
        history_page(2,"2")
        text_present("Membership reactivated")
        assert js("return [...document.querySelectorAll('[data-history-kind] button')].find(b=>b.textContent.trim()==='Next history page').disabled")
        click("Previous history page")
        history_page(1,"1")
        js("window.fetch=window.__fmrHistoryFetch;delete window.__fmrHistoryFetch;delete window.__fmrFailHistory;delete window.__fmrHistoryFailures")
        fill("historyPageSize","15")
        wait(lambda:js("return [...document.querySelectorAll('[data-history-kind] [data-history-cursor]')].map(e=>e.dataset.historyCursor).join(',')==='1,2'"),"history page size reset")
        print("ADM05B_HISTORY_PAGINATION_RECOVERY_PASSED",flush=True)
        history("trips","Trip history")
        text_present(fixture["purpose"])
        logout()
        print("ADM05B_HISTORY_BROWSER_PASSED",flush=True)


        # Real tenant-mode layout coverage, separate from the write workflow.
        # Only synthetic fixtures; no login screenshots or browser storage dumps.
        preview_dir=os.environ.get("FMR_TENANT_SCREENSHOT_DIR")
        if preview_dir:
            directory=pathlib.Path(preview_dir)
            directory.mkdir(parents=True,exist_ok=True)
        def capture(name):
            if preview_dir:
                assert js("return !!document.querySelector('#dashboard-main') && !document.querySelector('input[type=password]')"),"authenticated synthetic workspace only"
                wait(lambda:js("return document.fonts.status==='loaded'"),"fonts loaded")
                (directory / (name+".png")).write_bytes(base64.b64decode(cdp("Page.captureScreenshot",{"format":"png"})["data"],validate=True))
        def geometry(w,label):
            result=js("""
              const main=document.querySelector('#dashboard-main'),header=document.querySelector('.fmr-dashboard__header'),footer=document.querySelector('footer[aria-label="Product ownership"]');
              const width=document.documentElement.clientWidth, rect=e=>e.getBoundingClientRect();
              const inside=e=>rect(e).width===0 || (rect(e).left>=-1&&rect(e).right<=width+1);
              const controls=[...document.querySelectorAll('#dashboard-main button,#dashboard-main input:not([type=checkbox]):not([type=radio]),#dashboard-main select,#dashboard-main textarea,.fmr-dashboard__header button,.fmr-dashboard__menu-toggle')].filter(e=>!e.closest('.fmr-data-table__scroll')&&!e.closest('dialog:not([open])'));
              return {viewport:innerWidth,width,scroll:document.documentElement.scrollWidth,
                inside:[main,header,...controls].every(inside),footerAfter:rect(footer).top>=rect(main).bottom-1,
                touch:[...header.querySelectorAll('button'),...document.querySelectorAll('.fmr-dashboard__menu-toggle')].every(e=>rect(e).height>=44)};
            """)
            assert result["viewport"]==w and result["scroll"]<=result["width"]+1 and result["inside"] and result["footerAfter"] and result["touch"],(label,w,result)
            assert_workspace_design(js,label,w)
        # Exercise the actual tenant login before supplying synthetic credentials.
        command("/url",{"url":origin+"/login"})
        field("organizationId")
        login_sizes=[(320,568,True),(390,844,True),(768,1024,False),(1157,768,False),(1280,800,False),(1366,768,False),(1440,900,False),(1920,1080,False),(2560,1440,False)]
        for w,h,mobile in login_sizes:
            viewport(w,h,mobile)
            js("window.scrollTo(0,0)")
            assert js("""
              const f=document.querySelector('.fmr-login-form'), width=document.documentElement.clientWidth;
              const controls=[...f.querySelectorAll('input,button')];
              return innerWidth===arguments[0] && document.documentElement.scrollWidth<=width+1 &&
                document.querySelectorAll('main').length===1 && document.querySelectorAll('form').length===1 &&
                controls.every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=width+1&&r.height>=44;}) &&
                [...f.querySelectorAll('input')].every(e=>e.value===''&&parseFloat(getComputedStyle(e).fontSize)>=16) &&
                f.querySelector('button[type=submit]').getBoundingClientRect().bottom<=innerHeight;
            """,w),(w,h,"tenant login geometry")
        print("TENANT_LOGIN_RESPONSIVE_PASS",len(login_sizes),flush=True)
        # Failure feedback is generic, manually dismissible and expires after reading.
        viewport(390,844,True)
        fill("organizationId",fixture["admin"]["organizationId"])
        fill("email","nonexistent-feedback@example.invalid")
        fill("password","synthetic-invalid-password")
        click("Sign in")
        text_present("Sign-in unsuccessful")
        assert js("return !!document.querySelector('.fmr-feedback [aria-label=\"Dismiss message\"]') && document.querySelector('[name=password]').value===''")
        wait(lambda:js("return (()=>{const b=document.querySelector('.fmr-feedback [aria-label=\"Dismiss message\"]');if(!b)return false;b.click();return true;})()"),"dismiss login feedback")
        wait(lambda:js("return !document.querySelector('.fmr-feedback .fmr-alert')"),"login feedback dismissed")
        print("TENANT_LOGIN_FEEDBACK_DISMISS_VERIFIED",flush=True)
        checks=0
        wide_checks=0
        for who,route,section in [("admin","/admin","Employees"),("fleet","/fleet-manager","Overview"),("driver","/driver","Overview"),("finance","/finance-manager","Overview")]:
            viewport(1440,900,False)
            login(who)
            if who=="admin":
                expect_counts(24,1,21,1,1)
                # Check the real overview separately from the long employee register.
                for w,h,mobile in login_sizes:
                    viewport(w,h,mobile)
                    js("window.scrollTo(0,0)")
                    geometry(w,"admin overview")
                    assert js("""
                      const grid=document.querySelector('[aria-label="Membership statistics"]'),cards=[...grid.children];
                      return cards.length===5 && cards.every(e=>{const r=e.getBoundingClientRect(),g=grid.getBoundingClientRect();
                        return r.left>=g.left-1&&r.right<=g.right+1&&r.width>=Math.min(272,g.width)-1 && e.scrollWidth<=e.clientWidth+1 &&\n                        parseFloat(getComputedStyle(e.querySelector(".fmr-stat-card__label")).fontSize)>=16 &&\n                        parseFloat(getComputedStyle(e.querySelector(".fmr-stat-card__detail")).fontSize)>=15 &&\n                        [...e.querySelectorAll("button")].every(b=>b.scrollWidth<=b.clientWidth+1);});
                    """),(w,"admin metric grid")
                    capture("admin-overview-"+str(w)+"x"+str(h))
                viewport(1440,900,False)
                nav("Employees")
            wait(lambda:js("return location.pathname===arguments[0] && document.querySelector('.fmr-dashboard__profile-name')?.textContent.includes('Synthetic Browser Employee')",route),"tenant role and profile")
            for w,h,mobile in [(320,568,True),(390,844,True),(430,932,True),(844,390,True),(768,1024,False),(1023,768,False),(1024,768,False),(1280,800,False),(1440,900,False)]:
                viewport(w,h,mobile)
                compact=w<1024
                wait(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle')===arguments[0] && !!document.querySelector('.fmr-dashboard__sidebar-toggle')!==arguments[0]",compact),"tenant navigation breakpoint")
                js("window.scrollTo(0,0)")
                geometry(w,who)
                assert js("return document.querySelectorAll(\'.fmr-dashboard__brand svg[data-brand=\\\"fleet-master\\\"]\').length===1"),(who,w,"shared original brand mark")
                assert js("return (getComputedStyle(document.querySelector('.fmr-dashboard__breadcrumb')).display==='none')===arguments[0]",compact),"breadcrumb visibility"
                if w in (390,844,1440):
                    capture(who+"-"+str(w)+"x"+str(h))
                if compact:
                    open_menu()
                    assert js("""
                      const d=document.querySelector('.fmr-workspace-drawer'),r=d.getBoundingClientRect(),buttons=[...d.querySelectorAll('.fmr-dashboard__navigation button')],first=buttons[0].getBoundingClientRect();
                      return r.left>=-1&&r.right<=document.documentElement.clientWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&d.scrollWidth<=d.clientWidth+1&&buttons.every(b=>Math.abs(b.getBoundingClientRect().left-first.left)<=2&&b.getBoundingClientRect().height>=44);
                    """),(who,w,"tenant drawer geometry")
                    if w==390:
                        capture(who+"-menu-390x844")
                    cdp("Input.dispatchKeyEvent",{"type":"keyDown","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    cdp("Input.dispatchKeyEvent",{"type":"keyUp","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    wait(lambda:js("return !document.querySelector('.fmr-workspace-drawer') && document.activeElement?.classList.contains('fmr-dashboard__menu-toggle')"),"tenant focus restored")
                else:
                    click("Collapse")
                    wait(lambda:js("return document.querySelector('.fmr-dashboard').dataset.sidebarCollapsed==='true'"),"tenant collapsed")
                    geometry(w,who+" collapsed")
                    click("Expand")
                    wait(lambda:js("return document.querySelector('.fmr-dashboard').dataset.sidebarCollapsed==='false'"),"tenant expanded")
                checks+=1
                print("TENANT_RESPONSIVE_PASS",who,w,flush=True)
            for w,h in [(1920,1080),(2560,1440)]:
                viewport(w,h,False)
                wait(lambda:js("return !!document.querySelector('.fmr-dashboard__sidebar-toggle')"),"wide desktop navigation")
                js("window.scrollTo(0,0)")
                geometry(w,who+" wide desktop")
                capture(who+"-"+str(w)+"x"+str(h))
                wide_checks+=1
            for boundary in (1157,1158,1280,1366):
                viewport(boundary,800,False)
                geometry(boundary,who+" action boundary")
                assert_action_breakpoint(js,who,boundary)
            if who=="admin":
                # The tenant directory uses real 15-record server pages, not DOM fillers.
                viewport(1157,500,False)
                # ADM-03 adds status navigation; the short laptop rail now overflows.
                assert_admin_scroll(js,cdp,"tenant admin laptop",True)
                viewport(1920,540,False)
                assert_admin_scroll(js,cdp,"tenant admin wide desktop",False)
                viewport(390,568,True)
                wait(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle')"),"tenant compact scroll layout")
                assert_admin_mobile_scroll(js,cdp,"tenant admin phone")
            # Representative connected screens on a narrow phone. Navigation only.
            viewport(390,844,True)
            wait(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle') && !document.querySelector('.fmr-dashboard__sidebar-toggle')"),"mobile navigation settled")
            # Selecting the active section must retain loaded data. Exercise
            # all roles, not only the admin's single-section navigation.
            text_present("Organization "+fixture[who]["organizationId"])
            nav(section)
            wait(lambda:js("return !document.querySelector('.fmr-workspace-drawer')"),"active section drawer dismissed")
            assert js("return document.querySelector('.fmr-trip-workspace').innerText.includes(arguments[0]) && !document.querySelector('.fmr-trip-workspace').innerText.includes('Loading organization records…')","Organization "+fixture[who]["organizationId"]), (who,"active section lost loaded records")
            if who=="admin":
                text_present("Synthetic Browser Employee")
            target={"admin":"Employees","fleet":"Add Vehicle","driver":"My trips","finance":"Trip budgets"}[who]
            nav(target)
            wait(lambda:js("return document.querySelector('.fmr-trip-workspace h2')?.textContent===arguments[0] && !document.querySelector('.fmr-workspace-drawer')",target),"tenant mobile section")
            text_present("Organization "+fixture[who]["organizationId"])
            if who=="fleet":
                field("plate_number")
            elif who in ("driver","finance"):
                text_present(fixture["purpose"])
            geometry(390,who+" mobile section")
            if who=="fleet":
                nav("Vehicles")
                wait(lambda:js("return document.querySelector('.fmr-trip-workspace h2')?.textContent==='Vehicles'"),"tenant vehicle register")
                text_present(fixture["plate"])
                geometry(390,"fleet mobile vehicles")
            selector=".fmr-data-table--records" if who=="admin" else ".fmr-tenant-record"
            wait(lambda:js("return !!document.querySelector(arguments[0])",selector),"tenant record visible")
            capture_record_preview(js,cdp,preview_dir,"register-"+who+"-390",selector)
            logout()
        # Exercise the existing-account recipient flow only after legacy
        # directory and responsive assertions, without changing their fixtures.
        viewport(390,844,True)
        login("foreign")
        click("Accept organization invitation")
        field("acceptInvitationId")
        fill("acceptInvitationId",fixture["acceptance"]["invitationId"])
        fill("acceptInvitationCredential",fixture["acceptance"]["secret"])
        geometry(390,"invitation acceptance")
        click("Submit invitation acceptance")
        text_present("Invitation accepted. Your membership is pending Administrator approval.")
        text_present("Organization "+fixture["foreign"]["organizationId"])
        assert js("return location.pathname==='/fleet-manager' && !document.querySelector('[name=acceptInvitationCredential]')")
        logout()
        # New employee registration is exercised without an existing session.
        wait(lambda:js("return [...document.querySelectorAll('a')].some(a=>a.textContent.trim()==='Register with an invitation')"),"registration available")
        command("/url",{"url":origin+"/create-account"})
        field("invitationId")
        assert js("return !sessionStorage.getItem('token')")
        for w,h,mobile in [(320,568,True),(390,844,True),(1280,800,False)]:
            viewport(w,h,mobile)
            assert js("return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"),("registration width",w)
        viewport(390,844,True)
        for n,v in {"invitationId":fixture["registration"]["invitationId"],"secret":fixture["registration"]["secret"],"firstname":"New","lastname":"Employee","password":fixture["password"],"confirmation":fixture["password"]}.items():
            fill(n,v)
        click("Register invited account")
        text_present("Your account and membership are pending identity verification and Administrator approval.")
        assert js("return !sessionStorage.getItem('token') && !document.querySelector('[name=secret]') && !document.querySelector('[name=password]')")
        # A separate pending account uses the trusted test harness challenge.
        # Preserve the original browser-registered account's pending state.
        command("/url",{"url":origin+"/verify-account"})
        field("verificationReference")
        assert js("return !sessionStorage.getItem('token')")
        for w,h,mobile in [(320,568,True),(390,844,True),(1280,800,False)]:
            viewport(w,h,mobile)
            assert js("return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"),("verification width",w)
        viewport(390,844,True)
        fill("verificationReference",fixture["verification"]["challengeId"])
        fill("verificationCredential",fixture["verification"]["secret"])
        click("Verify employee account")
        text_present("Your identity is verified. Your organization membership is still pending Administrator approval.")
        assert js("return !sessionStorage.getItem('token') && !document.querySelector('[name=verificationCredential]')")
        assert checks==36 and wide_checks==8
        print("TENANT_WIDE_RESPONSIVE_PASS",wide_checks,flush=True)
        print("TENANT_RESPONSIVE_CHECKS_PASSED 36",flush=True)
        print("TENANT_BROWSER_WORKFLOW_PASSED",flush=True)
    finally:
        if session:
            try:request("DELETE","/session/"+session)
            except Exception:pass
        process.terminate()
        try:process.wait(timeout=5)
        except subprocess.TimeoutExpired:process.kill();process.wait()

if __name__=="__main__":
    run()
