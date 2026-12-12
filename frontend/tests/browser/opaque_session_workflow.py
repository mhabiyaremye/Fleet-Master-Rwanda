"""Synthetic actual Chromium HTTPS integration, using the existing cookie transport."""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import urllib.request
from responsive import until

def run():
    f=json.loads(os.environ["FMR_OPAQUE_BROWSER_FIXTURE"])
    origin=f["origin"]
    assert origin.startswith("https://127.0.0.1:")
    driver=shutil.which("chromedriver")
    if not driver and os.environ.get("CHROMEWEBDRIVER"):
        p=pathlib.Path(os.environ["CHROMEWEBDRIVER"])
        driver=str(p/"chromedriver" if p.is_dir() else p)
    chrome=shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    assert driver and chrome
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    process=subprocess.Popen([driver,f"--port={port}","--allowed-ips=127.0.0.1"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    session=None
    def request(method,path,data=None,timeout=30):
        req=urllib.request.Request(f"http://127.0.0.1:{port}"+path,data=None if data is None else json.dumps(data).encode(),headers={"Content-Type":"application/json"},method=method)
        with urllib.request.urlopen(req,timeout=timeout) as response:
            return json.load(response)["value"]
    try:
        until(lambda:request("GET","/status").get("ready"),"ChromeDriver ready")
        session=request("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"chrome","goog:chromeOptions":{"binary":chrome,"args":["--headless=new","--no-sandbox","--disable-dev-shm-usage","--ignore-certificate-errors-spki-list="+f["pin"]]}}}},timeout=60)["sessionId"]
        def command(path,data):return request("POST","/session/"+session+path,data)
        def js(script,*args):return command("/execute/sync",{"script":script,"args":list(args)})
        def async_js(script,*args):
            result=command("/execute/async",{"script":script,"args":list(args)})
            assert result=={"ok":True},"Browser assertion failed"
        def cookie():
            cookies=request("GET","/session/"+session+"/cookie")
            matches=[c for c in cookies if c["name"]=="__Host-fmr_session"]
            assert len(matches)==1
            c=matches[0]
            assert c["secure"] and c["httpOnly"] and c["path"]=="/" and c["sameSite"]=="Lax"
            assert c["domain"]=="127.0.0.1" and len(c["value"])==43
            return c["value"]
        command("/url",{"url":origin+"/"})
        assert js("return location.origin===arguments[0]&&isSecureContext&&document.title==='Disposable session acceptance'",origin)
        async_js("""
          const done=arguments[arguments.length-1],f=arguments[0];
          (async()=>{
            const {createCookieApiClient}=await import('/cookie-api.js');
            let context={generation:0};
            const client=createCookieApiClient({mode:'tenant',getContext:()=>context});
            const check=(v)=>{if(!v)throw Error('assertion');};
            const accept=(r)=>{check(r.ok&&r.generation===context.generation);context={generation:context.generation+1,sessionVersion:r.data.sessionVersion,csrfToken:r.data.csrfToken};};
            const login=await client.request('login',{json:{email:f.email,password:f.password,organizationId:f.organizationId}});
            check(login.ok&&login.data.profile.organizationId===f.organizationId&&login.data.profile.role==='Fleet Manager');
            accept(login);
            check(!document.cookie.includes('__Host-fmr_session')&&localStorage.length===0&&sessionStorage.length===0);
            const me=await client.request('me');check(me.ok&&me.data.sessionVersion===context.sessionVersion);
            const path='/api/tenant/vehicles';
            const read=await client.request('business',{path});check(read.ok&&read.data.rows.length===1&&read.data.rows[0].vehicle_id===f.vehicleId);
            const bad=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1','X-FMR-Session-Version':context.sessionVersion},body:JSON.stringify({vehicleId:f.vehicleId})});check(bad.status===403);
            const foreign=await client.request('business',{path,method:'POST',json:{vehicleId:f.foreignVehicleId}});check(foreign.status===403);
            const update=await client.request('business',{path,method:'POST',json:{vehicleId:f.vehicleId}});check(update.ok&&update.data.rows[0].make==='Opaque fixture updated');
            // Keep only in-memory session proof, no raw cookie access.
            window.__opaque={client,accept,getContext:()=>context,clear:()=>{context={generation:context.generation+1};}};
          })().then(()=>done({ok:true}),()=>done({ok:false}));
        """,f)
        old=cookie()
        async_js("""
          const done=arguments[arguments.length-1],f=arguments[0];
          (async()=>{
            const state=window.__opaque,previous=state.getContext();
            const r=await state.client.request('login',{json:{email:f.email,password:f.password,organizationId:f.peerOrganizationId}});
            if(!r.ok||r.data.profile.organizationId!==f.peerOrganizationId||r.data.profile.role!=='Driver'||r.data.sessionVersion===previous.sessionVersion||r.data.csrfToken===previous.csrfToken)throw Error('rotation');
            state.accept(r);
            const read=await state.client.request('business',{path:'/api/tenant/vehicles'});if(read.status!==403)throw Error('role');
            const denied=await fetch('/api/tenant/auth/logout',{method:'POST',headers:{'X-FMR-Request':'1','X-FMR-Session-Version':state.getContext().sessionVersion,'X-FMR-CSRF':previous.csrfToken}});if(denied.status!==403)throw Error('old proof');
          })().then(()=>done({ok:true}),()=>done({ok:false}));
        """,f)
        assert cookie()!=old
        async_js("""
          const done=arguments[arguments.length-1];
          (async()=>{
            const s=window.__opaque;
            const r=await s.client.request('logout');if(!r.ok||r.status!==204)throw Error('logout');
            s.clear();const me=await s.client.request('me');if(me.status!==401)throw Error('replay');
            if(document.cookie.includes('__Host-fmr_session')||localStorage.length||sessionStorage.length)throw Error('storage');
            delete window.__opaque;
          })().then(()=>done({ok:true}),()=>done({ok:false}));
        """)
        assert not any(c["name"]=="__Host-fmr_session" for c in request("GET","/session/"+session+"/cookie"))
        print("ADM06B_CHROMIUM_COOKIE_TRANSPORT_PASSED",flush=True)
    finally:
        if session:
            try:request("DELETE","/session/"+session)
            except Exception:pass
        process.terminate()
        try:process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill();process.wait()

if __name__=="__main__":
    run()
