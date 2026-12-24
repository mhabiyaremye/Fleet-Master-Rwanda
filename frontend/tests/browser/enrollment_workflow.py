"""Disposable Chromium registration with a fresh virtual authenticator."""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import time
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
        result=command("/execute/async",{"args":[f["options"],f.get("completion"),f.get("candidate")],"script":"""
          const opts=arguments[0],completion=arguments[1],candidate=arguments[2],done=arguments[arguments.length-1];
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
            const api='/api/tenant',authApi=api+'/auth';
            const jsonPost=(path,body,headers={})=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1',...headers},body:JSON.stringify(body)});
            let attempt,request;
            if(candidate){
              if((await fetch(authApi+'/me')).status!==401)throw Error('anonymous me');
              if((await jsonPost(authApi+'/login',candidate.admin)).status!==401)throw Error('privileged password-only');
              const started=await jsonPost(authApi+'/privileged/begin',candidate.admin);
              if(started.status!==200)throw Error('candidate begin '+started.status);
              attempt=await started.json();request=attempt.publicKey;
            }else{
              const auth=await fetch('/assertion-options',{headers:{'X-FMR-Request':'1'}});
              if(auth.status!==200)throw Error('assertion-options');
              request=await auth.json();
            }
            request.challenge=bytes(request.challenge);
            request.allowCredentials=request.allowCredentials.map(x=>({...x,id:bytes(x.id)}));
            const proof=await navigator.credentials.get({publicKey:request}),p=proof.response;
            const assertion={id:proof.id,rawId:b64(proof.rawId),type:proof.type,clientExtensionResults:proof.getClientExtensionResults(),response:{clientDataJSON:b64(p.clientDataJSON),authenticatorData:b64(p.authenticatorData),signature:b64(p.signature),userHandle:p.userHandle?b64(p.userHandle):null}};
            if(candidate){
              const proof={operationId:attempt.operationId,preauthCredential:attempt.preauthCredential,sourceBinding:attempt.sourceBinding,response:assertion};
              const complete=await jsonPost(authApi+'/privileged/complete',proof);
              if(complete.status!==200)throw Error('candidate complete '+complete.status);
              const session=await complete.json();
              if(session.profile.role!=='admin'||session.profile.membershipId!==candidate.member||!session.csrfToken||!session.sessionVersion||session.credential||session.token)throw Error('session projection');
              if(document.cookie.includes('__Host-fmr_session='))throw Error('candidate cookie readable');
              const headers={'X-FMR-Session-Version':session.sessionVersion};
              const me=await fetch(authApi+'/me');
              if(me.status!==200||(await me.json()).sessionVersion!==session.sessionVersion)throw Error('candidate bootstrap');
              const directory=await fetch(api+'/employees',{headers});
              if(directory.status!==200||(await directory.json()).employees.map(x=>x.membership_id).join(',')!==candidate.member)throw Error('candidate directory');
              if((await fetch(api+'/employees/'+candidate.foreignMember,{headers})).status!==404)throw Error('candidate foreign employee');
              if((await fetch(api+'/employees',{headers:{'X-FMR-Session-Version':'00000000-0000-0000-0000-000000000001'}})).status!==409)throw Error('candidate version');
              if((await jsonPost(authApi+'/privileged/complete',proof)).status!==409)throw Error('candidate repeat cookie');
              if((await jsonPost(authApi+'/privileged/complete',proof,{...headers,'X-FMR-CSRF':session.csrfToken})).status!==403)throw Error('fresh source binding replay');
              if((await jsonPost(authApi+'/logout',{},headers)).status!==403)throw Error('candidate csrf');
              const {createCookieSessionController}=await import('/fixture-ui/cookie-session.js');
              const controller=createCookieSessionController({mode:'tenant'});
              const restored=await controller.restore();
              if(restored.status!=='authenticated'||restored.profile.membershipId!==candidate.member||restored.csrfToken||restored.sessionVersion)throw Error('controller bootstrap');
              const viaController=await controller.requestBusiness({path:api+'/employees'});
              if(!viaController.ok||viaController.data.employees[0].membership_id!==candidate.member||!controller.isCurrent(viaController.generation))throw Error('controller directory');
              if(localStorage.length||sessionStorage.length)throw Error('candidate storage');
              done({ok:true});return;
            }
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
        if f.get("candidate") is not None:
            cookies=request("GET","/session/"+session+"/cookie")
            app_cookies=[c for c in cookies if c.get("name")=="__Host-fmr_session"]
            assert len(app_cookies)==1,"missing candidate session cookie"
            cookie=app_cookies[0]
            assert cookie.get("secure") is True and cookie.get("httpOnly") is True
            assert cookie.get("sameSite")=="Lax" and cookie.get("path")=="/"
            result=command("/execute/async",{"args":[f["candidate"]],"script":"""
              const candidate=arguments[0],{driver,admin,controllerAdmin,controllerMember,controllerOptions}=candidate,done=arguments[arguments.length-1],api='/api/tenant',auth=api+'/auth';
              const post=(path,body,headers={})=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1',...headers},body:JSON.stringify(body)});
              async function logout(){
                const me=await fetch(auth+'/me');
                if(me.status!==200)throw Error('logout me');
                const session=await me.json();
                const h={'X-FMR-Session-Version':session.sessionVersion,'X-FMR-CSRF':session.csrfToken};
                if((await post(auth+'/logout',{},h)).status!==204)throw Error('logout status');
                if((await fetch(auth+'/me')).status!==401||(await fetch(api+'/trips',{headers:h})).status!==401)throw Error('logout replay');
              }
              (async()=>{
                await logout();
                // Retain the per-account two-minute operation fence. An immediate fresh
                // challenge for the first account must remain unavailable.
                if((await post(auth+'/privileged/begin',admin)).status!==401)throw Error('retained preauth fence');
                const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
                const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
                controllerOptions.challenge=bytes(controllerOptions.challenge);controllerOptions.user.id=bytes(controllerOptions.user.id);
                if(controllerOptions.excludeCredentials)controllerOptions.excludeCredentials=controllerOptions.excludeCredentials.map(x=>({...x,id:bytes(x.id)}));
                const credential=await navigator.credentials.create({publicKey:controllerOptions}),r=credential.response;
                const enrollment={id:credential.id,rawId:b64(credential.rawId),type:credential.type,clientExtensionResults:credential.getClientExtensionResults(),response:{clientDataJSON:b64(r.clientDataJSON),attestationObject:b64(r.attestationObject),transports:r.getTransports()}};
                if((await post('/finish-controller',enrollment)).status!==204)throw Error('controller enrollment');
                if((await post('/finish-controller',enrollment)).status!==403)throw Error('controller enrollment replay');
                const {createCookieSessionController}=await import('/fixture-ui/cookie-session.js');
                const transport=async(path,options)=>{
                  if(path===auth+'/privileged/complete'&&options.headers.has('X-FMR-Session-Version')){
                    // Before the genuine assertion is consumed, exercise both
                    // corrupted and absent-source HTTP bindings.
                    const input=JSON.parse(options.body),last=input.sourceBinding.slice(-1);
                    const damaged=input.sourceBinding.slice(0,-1)+(last==='A'?'E':'A');
                    const wrong=await fetch(path,{...options,body:JSON.stringify({...input,sourceBinding:damaged})});
                    if(wrong.status!==403)throw Error('damaged source binding');
                    const noProof=new Headers(options.headers);noProof.delete('X-FMR-Session-Version');noProof.delete('X-FMR-CSRF');
                    const absent=await fetch(path,{...options,headers:noProof,credentials:'omit'});
                    if(absent.status!==403)throw Error('rotation presented as fresh');
                  }
                  return fetch(path,options);
                };
                const controller=createCookieSessionController({mode:'tenant',fetchImpl:transport});
                if((await controller.restore()).status!=='anonymous')throw Error('controller anonymous');
                // A second genuine assertion uses the actual controller's
                // WebAuthn browser adapter rather than the raw test fetch path.
                const privileged=await controller.signInPrivileged(controllerAdmin);
                if(!privileged.confirmed||controller.getSnapshot().profile.membershipId!==controllerMember)throw Error('controller privileged login '+privileged.status);
                const employees=await controller.requestBusiness({path:api+'/employees'});
                if(!employees.ok||employees.data.employees[0].membership_id!==controllerMember)throw Error('controller privileged access');
                globalThis.fmrFixtureController=controller;
                globalThis.fmrFixtureGeneration=controller.getSnapshot().generation;
                done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            # Preserve the actual two-minute per-account operation fence. A
            # genuine rotation of the just-issued session needs a new operation
            # after the old one expires; do not shorten or delete it.
            prior=[x for x in request("GET","/session/"+session+"/cookie") if x.get("name")=="__Host-fmr_session"]
            assert len(prior)==1,"missing prior rotation cookie"
            time.sleep(121)
            result=command("/execute/async",{"args":[f["candidate"]["controllerAdmin"]],"script":"""
              const input=arguments[0],done=arguments[arguments.length-1],api='/api/tenant',auth=api+'/auth';
              (async()=>{
                const controller=globalThis.fmrFixtureController,old=controller.getSnapshot();
                const before=await fetch(auth+'/me');
                if(before.status!==200)throw Error('rotation source me');
                const source=await before.json(),oldHeaders={'X-FMR-Session-Version':source.sessionVersion};
                const rotated=await controller.signInPrivileged(input);
                if(!rotated.confirmed||controller.isCurrent(old.generation)||controller.getSnapshot().profile.membershipId!==old.profile.membershipId)throw Error('rotation result');
                const after=await fetch(auth+'/me');
                if(after.status!==200)throw Error('rotated me');
                const current=await after.json();
                if(current.sessionVersion===source.sessionVersion||current.csrfToken===source.csrfToken)throw Error('rotation proof reused');
                if((await fetch(api+'/employees',{headers:oldHeaders})).status!==409)throw Error('old generation accepted');
                if(!(await controller.requestBusiness({path:api+'/employees'})).ok)throw Error('rotated business');
                globalThis.fmrFixtureGeneration=controller.getSnapshot().generation;
                done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            current=[x for x in request("GET","/session/"+session+"/cookie") if x.get("name")=="__Host-fmr_session"]
            assert len(current)==1 and current[0]["value"]!=prior[0]["value"],"rotation cookie unchanged"
            assert current[0].get("httpOnly") is True and current[0].get("secure") is True
            print("ADM06D2C5_PRIVILEGED_ROTATION_BROWSER_PASSED",flush=True)
            # Use distinct real browser tabs with one shared host cookie. Only
            # the controller under test reads the authoritative profile.
            original=request("GET","/session/"+session+"/window")
            peer=command("/window/new",{"type":"tab"})["handle"]
            assert original!=peer
            command("/window",{"handle":peer})
            command("/url",{"url":f["origin"]+"/"})
            result=command("/execute/async",{"args":[f["candidate"]["controllerMember"]],"script":"""
              const member=arguments[0],done=arguments[arguments.length-1];
              (async()=>{
                const {createCookieSessionController}=await import('/fixture-ui/cookie-session.js');
                const peer=createCookieSessionController({mode:'tenant'});
                const state=await peer.restore();
                if(state.status!=='authenticated'||state.profile.membershipId!==member)throw Error('peer bootstrap');
                globalThis.fmrPeerController=peer;
                globalThis.fmrPeerGeneration=state.generation;
                done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            command("/window",{"handle":original})
            result=command("/execute/async",{"args":[],"script":"""
              const done=arguments[arguments.length-1];
              (async()=>{
                const controller=globalThis.fmrFixtureController;
                // Real tab switch must invalidate pre-switch data. A foreground
                // read may already be in flight; wait for matching confirmation.
                if(controller.isCurrent(globalThis.fmrFixtureGeneration))throw Error('old foreground generation survived');
                if(controller.getSnapshot().status!=='authenticated')await controller.restore();
                if(controller.getSnapshot().status!=='authenticated'||!controller.getSnapshot().profile)throw Error('foreground revalidation');
                if(controller.isCurrent(globalThis.fmrFixtureGeneration))throw Error('old authority reactivated');
                // Exercise pagehide/pageshow handlers without assuming Chromium
                // has enabled BFCache in this disposable WebDriver context.
                const before=controller.getSnapshot().generation;
                window.dispatchEvent(new Event('pagehide'));
                if(controller.isCurrent(before)||controller.getSnapshot().profile||controller.getSnapshot().status!=='suspended')throw Error('pagehide authority');
                window.dispatchEvent(new Event('pageshow'));
                if((await controller.restore()).status!=='authenticated'||controller.isCurrent(before))throw Error('pageshow revalidation');
                if(!(await controller.signOut()).confirmed)throw Error('controller privileged logout');
                done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            command("/window",{"handle":peer})
            until(lambda:command("/execute/sync",{"args":[],"script":"return globalThis.fmrPeerController.getSnapshot().status==='session-changed';"}),"peer invalidation")
            result=command("/execute/async",{"args":[],"script":"""
              const done=arguments[arguments.length-1];
              (async()=>{
                const peer=globalThis.fmrPeerController;
                if(peer.isCurrent(globalThis.fmrPeerGeneration)||peer.getSnapshot().profile)throw Error('peer stale authority');
                try{await peer.requestBusiness({path:'/api/tenant/employees'});throw Error('peer request allowed');}
                catch(e){if(e.code!=='SESSION_REQUIRED')throw e;}
                if((await peer.restore()).status!=='session-changed')throw Error('peer implicit restore');
                if((await peer.restore({explicit:true})).status!=='anonymous')throw Error('peer explicit restore');
                peer.dispose();done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            request("DELETE","/session/"+session+"/window")
            command("/window",{"handle":original})
            result=command("/execute/async",{"args":[f["candidate"]["driver"]],"script":"""
              const driver=arguments[0],done=arguments[arguments.length-1],api='/api/tenant',auth=api+'/auth';
              (async()=>{
                const controller=globalThis.fmrFixtureController;
                const login=await controller.signIn(driver);
                if(!login.confirmed||controller.getSnapshot().profile.role!=='Driver')throw Error('controller driver login '+login.status);
                const allowed=await controller.requestBusiness({path:api+'/trips'});
                const denied=await controller.requestBusiness({path:api+'/employees'});
                if(!allowed.ok||denied.status!==403)throw Error('driver role boundary');
                if(!(await controller.signOut()).confirmed||controller.getSnapshot().status!=='anonymous')throw Error('controller logout');
                if((await fetch(auth+'/me')).status!==401)throw Error('controller revoked session');
                controller.dispose();done({ok:true});
              })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
            """})
            assert result=={"ok":True},str(result)
            print("ADM06D2C5_CROSS_TAB_BROWSER_PASSED",flush=True)
            print("ADM06D2C5_LIFECYCLE_BROWSER_PASSED",flush=True)
            assert not any(c.get("name")=="__Host-fmr_session" for c in request("GET","/session/"+session+"/cookie"))
            print("ADM06D2C5_BROWSER_APPLICATION_HTTP_PASSED",flush=True)
            # Qualify the actual compiled React App, not another fixture UI.
            # A separate real credential and accounts avoid shortening the
            # earlier rotation's account fence or modifying its assertions.
            if "appAdmin" in f["candidate"]:
                candidate=f["candidate"]
                for options_key,finish_path in [("appAdminOptions","/finish-app"),("appFleetOptions","/finish-fleet"),("appFinanceOptions","/finish-finance")]:
                    enrolled=command("/execute/async",{"args":[candidate[options_key],finish_path],"script":"""
                      const opts=arguments[0],path=arguments[1],done=arguments[arguments.length-1];
                      const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
                      const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
                      (async()=>{
                        opts.challenge=bytes(opts.challenge);opts.user.id=bytes(opts.user.id);
                        if(opts.excludeCredentials)opts.excludeCredentials=opts.excludeCredentials.map(x=>({...x,id:bytes(x.id)}));
                        const credential=await navigator.credentials.create({publicKey:opts}),r=credential.response;
                        const body={id:credential.id,rawId:b64(credential.rawId),type:credential.type,clientExtensionResults:credential.getClientExtensionResults(),
                          response:{clientDataJSON:b64(r.clientDataJSON),attestationObject:b64(r.attestationObject),transports:r.getTransports()}};
                        const post=()=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-FMR-Request':'1'},body:JSON.stringify(body)});
                        if((await post()).status!==204||(await post()).status!==403)throw Error('app enrollment');
                        done({ok:true});
                      })().catch(e=>done({ok:false,stage:e.message.slice(0,80)}));
                    """})
                    assert enrolled=={"ok":True},str(enrolled)
                def js(source,*args):
                    return command("/execute/sync",{"script":source,"args":list(args)})
                def go(path):
                    command("/url",{"url":f["origin"]+path})
                def wait_text(value):
                    until(lambda:js("return document.body.innerText.includes(arguments[0]);",value),value,timeout=20)
                def login(account,driver_method=False,invited_password=False):
                    assert (12<=len(account["password"])<=72) if invited_password else len(account["password"])>72
                    wait_text("Sign-in method")
                    if driver_method:
                        assert js("const r=document.querySelector('input[value=driver]');if(!r)return false;r.click();return r.checked;")
                    assert js("""const form=document.querySelector('form');if(!form)return false;
                      for(const [key,value] of Object.entries(arguments[0])){
                        const input=form.elements.namedItem(key);
                        if(!input||(input.maxLength>=0&&input.maxLength<value.length))return false;
                        input.value=value;
                      }
                      form.requestSubmit();return true;""",account)
                def verify_me(account,member,role):
                    result=command("/execute/async",{"args":[account["organizationId"],member,role],"script":"""
                      const [org,member,role,done]=arguments;
                      (async()=>{const r=await fetch('/api/tenant/auth/me'),d=await r.json();
                        done(r.status===200&&d.profile.organizationId===org&&d.profile.membershipId===member&&d.profile.role===role&&
                          !document.cookie.includes('__Host-fmr_session')&&localStorage.length===0&&sessionStorage.length===0&&!d.token);
                      })().catch(()=>done(false));
                    """})
                    assert result is True
                    cookies=request("GET","/session/"+session+"/cookie")
                    assert any(c.get("name")=="__Host-fmr_session" and c.get("httpOnly") and c.get("secure") for c in cookies)
                def logout():
                    assert js("const b=[...document.querySelectorAll('button')].find(x=>x.innerText==='Log out');if(!b)return false;b.click();return true;")
                    try:wait_text("Sign-in method")
                    except AssertionError as error:
                        state=js("return {path:location.pathname,heading:document.querySelector('h1')?.innerText,protected:!!document.querySelector('.fmr-dashboard')};")
                        raise AssertionError("Actual App logout not confirmed; "+str(state)) from error
                    assert not any(c.get("name")=="__Host-fmr_session" for c in request("GET","/session/"+session+"/cookie"))
                    assert command("/execute/async",{"args":[],"script":"const done=arguments[0];fetch('/api/tenant/auth/me').then(r=>done(r.status)).catch(()=>done(0));"})==401
                go("/admin")
                wait_text("Sign-in method")
                assert js("return location.pathname==='/login'&&!document.querySelector('.fmr-dashboard');")
                login(candidate["appAdmin"])
                wait_text("Administrator Dashboard")
                wait_text("Organization "+candidate["appAdmin"]["organizationId"])
                verify_me(candidate["appAdmin"],candidate["appAdminMember"],"admin")
                if "appInvitation" in candidate:
                    wait_text("Invite employee")
                    assert js("""const form=[...document.querySelectorAll('form')].find(f=>f.elements.namedItem('employeeId'));
                      if(!form)return false;
                      for(const [key,value] of Object.entries(arguments[0])){const input=form.elements.namedItem(key);if(!input)return false;input.value=value;}
                      form.requestSubmit();return true;""",candidate["appInvitation"])
                    wait_text("Invitation queued for delivery")
                    # Compact Chromium mounts workspace navigation only when its
                    # real Menu dialog is opened. Exercise the same responsive
                    # navigation path a user would use; keep the approval proof.
                    if js("return !!document.querySelector('.fmr-dashboard__menu-toggle');"):
                        assert js("const b=document.querySelector('.fmr-dashboard__menu-toggle');if(!b||b.disabled)return false;b.click();return true;")
                    until(lambda:js("return !!document.querySelector('button[title=\"Pending applications\"]:not([disabled])');"),"pending navigation enabled")
                    assert js("const b=document.querySelector('button[title=\"Pending applications\"]:not([disabled])');if(!b)return false;b.click();return true;")
                    until(lambda:js("return [...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')===arguments[0]&&!b.disabled);","View employee "+candidate["appPendingEmployee"]),"pending employee")
                    assert js("const b=[...document.querySelectorAll('button')].find(x=>x.getAttribute('aria-label')===arguments[0]);if(!b||b.disabled)return false;b.click();return true;","View employee "+candidate["appPendingEmployee"])
                    wait_text("Approve employee")
                    assert js("const select=document.querySelector('select[name=membershipDecisionRole]');if(!select||select.disabled)return false;select.value='Driver';select.dispatchEvent(new Event('change',{bubbles:true}));return true;")
                    until(lambda:js("return [...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='Approve employee'&&!b.disabled);"),"approval enabled")
                    assert js("const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Approve employee');if(!b||b.disabled)return false;b.click();return true;")
                    wait_text("Confirm employee approval")
                    assert js("const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Confirm approval');if(!b||b.disabled)return false;b.click();return true;")
                    wait_text("Membership decision recorded")
                    assert js("return sessionStorage.length===0&&!document.cookie.includes('__Host-fmr_session');")

                go("/driver")
                wait_text("Administrator Dashboard")
                assert js("return location.pathname==='/admin'&&!document.body.innerText.includes('Driver Dashboard');")
                logout()
                # Real invited account creation and email verification. The
                # trusted observer reads only committed synthetic outbox data.
                def mailbox(key):
                    inbox=pathlib.Path(candidate[key]);until(inbox.is_file,"synthetic mailbox")
                    return json.loads(inbox.read_text())
                def submit_fields(fields):
                    assert js("""const form=document.querySelector(\'form\');if(!form)return false;
                      for(const [key,value] of Object.entries(arguments[0])){
                        const field=form.elements.namedItem(key);if(!field||field.disabled||(field.maxLength>=0&&field.maxLength<value.length))return false;field.value=value;
                      }form.requestSubmit();return true;""",fields)
                go("/create-account")
                wait_text("Create account")
                invitation=mailbox("appInvitationFile")
                submit_fields({**invitation,"firstname":"Synthetic","lastname":"Invited App","password":candidate["appInvitePassword"],"confirmation":candidate["appInvitePassword"]})
                wait_text("Registration received")
                invitation=None
                go("/verify-account")
                wait_text("Verify email")
                verification=mailbox("appVerificationFile")
                submit_fields(verification)
                wait_text("Email verified. Membership approval is still required")
                verification=None
                go("/login")
                login({"organizationId":candidate["appAdmin"]["organizationId"],"email":candidate["appInvitation"]["email"],"password":candidate["appInvitePassword"]},True,True)
                wait_text("Unable to sign in. Check your credentials")
                assert not any(c.get("name")=="__Host-fmr_session" for c in request("GET","/session/"+session+"/cookie"))
                print("ADM06D2C5_PRODUCT_APP_INVITED_REGISTRATION_PASSED",flush=True)
                # Real recovery UI, using only a disposable trusted mailbox file
                # from the server witness. No synthetic token is returned by HTTP.
                go("/recover-account")
                wait_text("Recover account")
                assert js("const form=document.querySelector('form');if(!form)return false;form.elements.namedItem('email').value=arguments[0];form.requestSubmit();return true;",candidate["appDriver"]["email"])
                try:
                    wait_text("If the account is eligible")
                except AssertionError as error:
                    # Report only fixed UI classifications, never email, token,
                    # response bodies, cookies, or arbitrary page text.
                    state=js("""const t=document.body.innerText;
                      return {recoveryRoute:location.pathname==='/recover-account',
                        throttled:t.includes('Too many attempts'),
                        rejected:t.includes('The request could not be confirmed'),
                        unconfirmed:t.includes('Unable to complete the request securely'),
                        checking:t.includes('Checking secure session'),
                        locked:t.includes('Confirm browser session'),
                        formDisabled:!!document.querySelector('form fieldset:disabled'),
                        invalidEmail:!!document.querySelector('input[name=email]:invalid')};""")
                    raise AssertionError("Actual App recovery confirmation missing; "+str(state)) from error
                inbox=pathlib.Path(candidate["appRecoveryFile"])
                until(inbox.is_file,"synthetic recovery mailbox")
                recovery_token=json.loads(inbox.read_text())["token"]
                go("/reset-password")
                wait_text("Reset password")
                assert js("""const form=document.querySelector('form');if(!form)return false;
                  for(const [key,value] of Object.entries(arguments[0])){
                    const input=form.elements.namedItem(key);if(!input||input.maxLength<value.length)return false;input.value=value;
                  }form.requestSubmit();return true;""",{"token":recovery_token,"newPassword":candidate["appDriverNewPassword"],"confirmation":candidate["appDriverNewPassword"]})
                wait_text("Password reset confirmed")
                recovery_token=None
                go("/login")
                login(candidate["appDriver"],True)
                wait_text("Unable to sign in. Check your credentials")
                driver_after_reset={**candidate["appDriver"],"password":candidate["appDriverNewPassword"]}
                login(driver_after_reset,True)
                wait_text("Driver Dashboard")
                wait_text("Organization "+candidate["appDriver"]["organizationId"])
                verify_me(candidate["appDriver"],candidate["appDriverMember"],"Driver")
                go("/admin")
                wait_text("Driver Dashboard")
                assert js("return location.pathname==='/driver'&&!document.body.innerText.includes('Administrator Dashboard');")
                logout()
                for account_key,member_key,role,path,wrong in [
                    ("appFleet","appFleetMember","Fleet Manager","/fleet-manager","/finance-manager"),
                    ("appFinance","appFinanceMember","Finance Manager","/finance-manager","/admin")]:
                    login(candidate[account_key])
                    wait_text(role+" Dashboard")
                    wait_text("Organization "+candidate[account_key]["organizationId"])
                    verify_me(candidate[account_key],candidate[member_key],role)
                    go(wrong)
                    wait_text(role+" Dashboard")
                    assert js("return location.pathname===arguments[0];",path)
                    logout()
                print("ADM06D2C5_PRODUCT_APP_ALL_ROLES_RECOVERY_PASSED",flush=True)
                print("ADM06D2C5_PRODUCT_APP_BROWSER_PASSED",flush=True)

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
