"""Disposable real Chromium WebAuthn assertion via CDP virtual authenticator.
The fixture key is generated for this test only; this is not enrollment.
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import urllib.request
from responsive import until

def run():
    f=json.loads(os.environ["FMR_STEP_UP_BROWSER_FIXTURE"])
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
        cdp("WebAuthn.addCredential",{"authenticatorId":auth,"credential":{"credentialId":f["credentialId"],"isResidentCredential":False,"rpId":"localhost","privateKey":f["privateKey"],"signCount":0}})
        command("/cookie",{"cookie":{"name":"__Host-fmr_session","value":f["sessionCredential"],"path":"/","secure":True,"httpOnly":True,"sameSite":"Lax"}})
        result=command("/execute/async",{"args":[{"version":f["version"],"csrf":f["csrf"]}],"script":"""
          const f=arguments[0],done=arguments[arguments.length-1];
          const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
          const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
          async function post(path,body){return fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1','X-FMR-Session-Version':f.version,'X-FMR-CSRF':f.csrf},body:JSON.stringify(body)});}
          (async()=>{
            if(!isSecureContext||document.cookie.includes('__Host-fmr_session'))throw Error('transport');
            if((await post('/mfa/sensitive',{})).status!==403)throw Error('pre-proof');
            const response=await post('/mfa/begin',{});if(!response.ok)throw Error('begin');
            const c=await response.json(),opts=c.publicKey;
            opts.challenge=bytes(opts.challenge);opts.allowCredentials=opts.allowCredentials.map(x=>({...x,id:bytes(x.id)}));
            const credential=await navigator.credentials.get({publicKey:opts}),r=credential.response;
            const assertion={challengeId:c.challengeId,credentialId:b64(credential.rawId),clientDataJSON:b64(r.clientDataJSON),authenticatorData:b64(r.authenticatorData),signature:b64(r.signature)};
            if((await post('/mfa/confirm',assertion)).status!==204)throw Error('confirm');
            if((await post('/mfa/sensitive',{})).status!==204)throw Error('effect');
            if((await post('/mfa/sensitive',{})).status!==403)throw Error('replay');
            if(localStorage.length||sessionStorage.length)throw Error('storage');
            done({ok:true});
          })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
        """})
        assert result=={"ok":True},str(result)
        cdp("WebAuthn.removeVirtualAuthenticator",{"authenticatorId":auth})
        print("ADM06D1_CHROMIUM_WEBAUTHN_PASSED",flush=True)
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
