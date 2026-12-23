"""Disposable Chromium registration with a fresh virtual authenticator."""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import urllib.request
from responsive import until

def run():
    f=json.loads(os.environ["FMR_ENROLLMENT_BROWSER_FIXTURE"])
    assert f["origin"].startswith("https://localhost:")
    driver=shutil.which("chromedriver")
    if not driver and os.environ.get("CHROMEWEBDRIVER"):
        p=pathlib.Path(os.environ["CHROMEWEBDRIVER"])
        driver=str(p/"chromedriver" if p.is_dir() else p)
    chrome=shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    assert driver and chrome
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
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
        def cdp(cmd,params):return command("/goog/cdp/execute",{"cmd":cmd,"params":params})
        command("/url",{"url":f["origin"]+"/"})
        cdp("WebAuthn.enable",{})
        auth=cdp("WebAuthn.addVirtualAuthenticator",{"options":{"protocol":"ctap2","transport":"internal","hasResidentKey":False,"hasUserVerification":True,"isUserVerified":True,"automaticPresenceSimulation":True}})["authenticatorId"]
        result=command("/execute/async",{"args":[f["options"],f.get("completion")],"script":"""
          const opts=arguments[0],completion=arguments[1],done=arguments[arguments.length-1];
          const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
          const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
          async function post(body){return fetch('/finish',{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1'},body:JSON.stringify(body)});}
          (async()=>{
            if(!isSecureContext)throw Error('transport');
            opts.challenge=bytes(opts.challenge);opts.user.id=bytes(opts.user.id);
            if(opts.excludeCredentials)opts.excludeCredentials=opts.excludeCredentials.map(x=>({...x,id:bytes(x.id)}));
            const credential=await navigator.credentials.create({publicKey:opts}),r=credential.response;
            const body={id:credential.id,rawId:b64(credential.rawId),type:credential.type,clientExtensionResults:credential.getClientExtensionResults(),response:{clientDataJSON:b64(r.clientDataJSON),attestationObject:b64(r.attestationObject),transports:r.getTransports()}};
            if((await post(body)).status!==204)throw Error('registration');
            if((await post(body)).status!==403)throw Error('replay');
            const auth=await fetch('/assertion-options',{headers:{'X-FMR-Request':'1'}});
            if(auth.status!==200)throw Error('assertion-options');
            const request=await auth.json();
            request.challenge=bytes(request.challenge);
            request.allowCredentials=request.allowCredentials.map(x=>({...x,id:bytes(x.id)}));
            const proof=await navigator.credentials.get({publicKey:request}),p=proof.response;
            const assertion={id:proof.id,rawId:b64(proof.rawId),type:proof.type,clientExtensionResults:proof.getClientExtensionResults(),response:{clientDataJSON:b64(p.clientDataJSON),authenticatorData:b64(p.authenticatorData),signature:b64(p.signature),userHandle:p.userHandle?b64(p.userHandle):null}};
            const send=body=>fetch('/assertion-verify',{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1'},body:JSON.stringify(body)});
            if(completion?.concurrent){
              const responses=await Promise.all([send(assertion),send(assertion)]);
              if(responses.map(r=>r.status).sort((a,b)=>a-b).join(',')!=='204,403')throw Error('single-session invariant');
            }else if((await send(assertion)).status!==(completion?.status??204))throw Error('assertion-verification');
            if(completion){
              if(document.cookie.includes('__Host-fmr-c4='))throw Error('cookie readable');
              const witness=await fetch('/session-witness',{headers:{'X-FMR-Request':'1'}});
              if(witness.status!==(completion.cookie?204:403))throw Error('session delivery');
            }
            if((await send(assertion)).status!==403)throw Error('assertion-replay');
            if(localStorage.length||sessionStorage.length)throw Error('storage');
            done({ok:true});
          })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
        """})
        assert result=={"ok":True},str(result)
        if f.get("completion") is not None:
            # WebDriver inspects the real cookie store, including HttpOnly
            # cookies that document.cookie cannot observe. Never log values.
            expected=f["completion"]["cookie"]
            assert type(expected) is bool
            cookies=request("GET","/session/"+session+"/cookie")
            session_cookies=[cookie for cookie in cookies if cookie.get("name")=="__Host-fmr-c4"]
            assert len(session_cookies)==int(expected),"unexpected completion cookie count"
            if expected:
                cookie=session_cookies[0]
                assert cookie.get("httpOnly") is True,"completion cookie is not HttpOnly"
                assert cookie.get("secure") is True,"completion cookie is not Secure"
                assert cookie.get("sameSite")=="Strict","completion cookie is not SameSite Strict"
                assert cookie.get("path")=="/","incorrect completion cookie path"
            print("ADM06D2C4_BROWSER_COOKIE_STORE_VERIFIED",flush=True)
        cdp("WebAuthn.removeVirtualAuthenticator",{"authenticatorId":auth})
        print("ADM06D2B2_CHROMIUM_REGISTRATION_PASSED",flush=True)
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
