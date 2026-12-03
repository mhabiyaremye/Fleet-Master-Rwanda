"""Real browser -> Express -> PostgreSQL. Synthetic fixtures only; no mocked APIs."""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import urllib.request
from responsive import until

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
        def nav(label):
            click(label)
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
