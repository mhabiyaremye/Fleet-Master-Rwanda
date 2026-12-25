"""Test the built, explicitly opted-in App against a synthetic loopback API.
Real Chromium verifies routing, cookie delivery, exact proof and no bearer use.
This is a UI contract witness, not a database or WebAuthn interoperability test.
"""
import base64
import datetime as dt
import hashlib
import json
import os
import pathlib
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from responsive import until, ROOT

VERSION="ad9a1be9-6773-482d-abe6-c2bf679e9f68"
CHALLENGE="609e3712-6592-4fcd-98e3-2faab901ecec"
CSRF="A"*43
COOKIE="__Host-fmr-ui-fixture=synthetic-driver"
now=dt.datetime.now(dt.timezone.utc)
def iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00","Z")
PROFILE={"success":True,"profile":{"firstname":"Synthetic","lastname":"Driver","role":"Driver","organizationId":"11","membershipId":"12","employeeId":"UI-12"},"sessionVersion":VERSION,"csrfToken":CSRF,"lastActivityAt":iso(now),"expiresAt":iso(now+dt.timedelta(hours=1))}
requests=[]
violations=[]
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(ROOT),**kwargs)
    def log_message(self,*_):
        pass
    def reply(self,status,data=None,cookie=None):
        raw=b"" if data is None else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Cache-Control","no-store")
        if data is not None:
            self.send_header("Content-Type","application/json")
        if cookie:
            self.send_header("Set-Cookie",cookie)
        self.send_header("Content-Length",str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
    def authorized(self):
        return COOKIE in (self.headers.get("Cookie") or "")
    def guard(self,method,path):
        requests.append((method,path))
        if self.headers.get("Authorization"):
            violations.append("bearer")
            self.reply(403,{"code":"BEARER_DENIED"})
            return False
        if method=="POST" and (self.headers.get("Origin")!=self.server.origin or self.headers.get("X-FMR-Request")!="1"):
            violations.append("origin or mutation marker")
            self.reply(403,{"code":"REQUEST_DENIED"})
            return False
        return True
    def do_GET(self):
        path=urlsplit(self.path).path
        if path.startswith("/api/") or path=="/auth/me":
            if not self.guard("GET",path):
                return
            if path=="/api/tenant/auth/me":
                self.reply(200,PROFILE) if self.authorized() else self.reply(401,{"code":"SESSION_REQUIRED"})
            elif path=="/api/tenant/trips" and self.authorized() and self.headers.get("X-FMR-Session-Version")==VERSION:
                self.reply(200,{"success":True,"trips":[],"nextCursor":None})
            else:
                violations.append("unexpected protected request")
                self.reply(403,{"code":"REQUEST_DENIED"})
            return
        if path in ("/","/login","/admin","/driver","/fleet-manager","/finance-manager","/create-account","/verify-account","/recover-account","/reset-password","/secure-session"):
            self.path="/index.html"
        super().do_GET()
    def do_POST(self):
        path=urlsplit(self.path).path
        if not self.guard("POST",path):
            return
        size=int(self.headers.get("Content-Length","0"))
        body=json.loads(self.rfile.read(size)) if size else None
        if path=="/api/tenant/auth/privileged/begin":
            self.reply(429,{"code":"RATE_LIMITED"})
        elif path=="/api/tenant/auth/login" and body=={"email":"driver@example.test","password":"Synthetic-passphrase-"+"x"*90,"organizationId":"11"} and not self.authorized():
            self.reply(200,PROFILE,COOKIE+"; Path=/; Secure; HttpOnly; SameSite=Strict")
        elif path=="/api/tenant/auth/logout" and self.authorized() and self.headers.get("X-FMR-Session-Version")==VERSION and self.headers.get("X-FMR-CSRF")==CSRF:
            self.reply(204,cookie=COOKIE+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0")
        elif path=="/api/tenant/auth/recovery/request" and body=={"email":"driver@example.test"} and not self.authorized():
            self.reply(202,{"success":True,"message":"Synthetic recovery request"})
        elif path=="/api/tenant/auth/recovery/consume" and body=={"token":CSRF,"newPassword":"Synthetic-reset-pass-"+"x"*90} and not self.authorized():
            self.reply(204)
        elif path=="/api/tenant/onboarding/registration" and body=={"invitationId":CHALLENGE,"secret":CSRF,"firstname":"Synthetic","lastname":"Employee","password":"Synthetic-invite-pass-1"} and not self.authorized():
            self.reply(201,{"success":True,"registration":{"ok":True,"invitationId":CHALLENGE,"organizationId":"11","membershipId":"19","status":"pending"}})
        elif path=="/api/tenant/onboarding/verification" and body=={"challengeId":CHALLENGE,"secret":CSRF} and not self.authorized():
            self.reply(200,{"success":True,"verification":{"ok":True,"organizationId":"11","membershipId":"19","accountStatus":"approved","membershipStatus":"pending"}})
        else:
            violations.append("unexpected mutation or invalid contract")
            self.reply(403,{"code":"REQUEST_DENIED"})

def run():
    driver=shutil.which("chromedriver")
    if not driver and os.environ.get("CHROMEWEBDRIVER"):
        p=pathlib.Path(os.environ["CHROMEWEBDRIVER"])
        driver=str(p/"chromedriver" if p.is_dir() else p)
    chrome=shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    assert driver and chrome
    with tempfile.TemporaryDirectory() as temp:
        cert=str(pathlib.Path(temp)/"cert.pem"); key=str(pathlib.Path(temp)/"key.pem")
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost"],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        public=subprocess.check_output(["openssl","x509","-in",cert,"-pubkey","-noout"])
        der=subprocess.check_output(["openssl","pkey","-pubin","-outform","DER"],input=public)
        pin=base64.b64encode(hashlib.sha256(der).digest()).decode()
        server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        server.origin=f"https://localhost:{server.server_port}"
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key)
        server.socket=context.wrap_socket(server.socket,server_side=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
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
            session=request("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"chrome","goog:chromeOptions":{"binary":chrome,"args":["--headless=new","--no-sandbox","--disable-dev-shm-usage","--ignore-certificate-errors-spki-list="+pin]}}}},timeout=60)["sessionId"]
            def command(path,data):
                return request("POST","/session/"+session+path,data)
            def js(source,*args):
                return command("/execute/sync",{"script":source,"args":list(args)})
            def go(path):
                command("/url",{"url":server.origin+path})
            def wait_text(value):
                until(lambda:js("return document.body.innerText.includes(arguments[0]);",value),value)
            def submit(values,driver_method=False):
                if driver_method:
                    assert js("const radio=document.querySelector('input[value=driver]');if(!radio)return false;radio.click();return radio.checked;")
                assert js("""const [values]=arguments;
                  const form=document.querySelector('form'); if(!form)return false;
                  for(const [name,value] of Object.entries(values)){const input=form.elements.namedItem(name);if(!input||input.maxLength>=0&&input.maxLength<value.length)return false;input.value=value;}
                  form.requestSubmit();return true;""",values)
            go("/login");wait_text("Sign-in method")
            assert js("return isSecureContext && !!navigator.locks;")
            js("sessionStorage.setItem('token','synthetic-stale-bearer'); sessionStorage.setItem('role','admin');")
            go("/admin");wait_text("Sign-in method")
            assert js("return location.pathname==='/login' && !document.querySelector('.fmr-dashboard');")
            submit({"organizationId":"11","email":"driver@example.test","password":"Synthetic-passphrase-"+"x"*90})
            wait_text("Too many sign-in attempts")
            assert ("POST","/api/tenant/auth/login") not in requests
            submit({"organizationId":"11","email":"driver@example.test","password":"Synthetic-passphrase-"+"x"*90},True)
            wait_text("Driver Dashboard");wait_text("Organization 11")
            assert js("return location.pathname==='/driver' && !document.cookie.includes('__Host-fmr-ui-fixture') && sessionStorage.getItem('token')==='synthetic-stale-bearer' && !localStorage.getItem('token');")
            go("/admin");wait_text("Driver Dashboard")
            assert js("return location.pathname==='/driver' && !document.body.innerText.includes('Administrator Dashboard');")
            assert js("const b=[...document.querySelectorAll('button')].find(x=>x.innerText==='Log out');if(!b)return false;b.click();return true;")
            wait_text("Sign-in method")
            go("/driver");wait_text("Sign-in method")
            go("/recover-account");wait_text("Recover account");submit({"email":"driver@example.test"});wait_text("If the account is eligible")
            go("/reset-password");wait_text("Reset password");submit({"token":CSRF,"newPassword":"Synthetic-reset-pass-"+"x"*90,"confirmation":"Synthetic-reset-pass-"+"x"*90});wait_text("Password reset confirmed")
            go("/create-account");wait_text("Create account");submit({"invitationId":CHALLENGE,"secret":CSRF,"firstname":"Synthetic","lastname":"Employee","password":"Synthetic-invite-pass-1","confirmation":"Synthetic-invite-pass-1"});wait_text("Registration received")
            go("/verify-account");wait_text("Verify email");submit({"challengeId":CHALLENGE,"secret":CSRF});wait_text("Email verified")
            assert js("return !document.querySelector('.fmr-dashboard');")
            assert not violations,violations
            for endpoint in ("/api/tenant/auth/login","/api/tenant/auth/logout","/api/tenant/auth/privileged/begin","/api/tenant/auth/recovery/request","/api/tenant/auth/recovery/consume","/api/tenant/onboarding/registration","/api/tenant/onboarding/verification"):
                assert requests.count(("POST",endpoint))==1,(endpoint,requests)
            print("FMR_CANDIDATE_UI_BROWSER_VERIFIED")
        finally:
            if session:
                try:request("DELETE","/session/"+session)
                except OSError:pass
            process.terminate();process.wait(timeout=10)
            server.shutdown();server.server_close();thread.join(timeout=5)
if __name__=="__main__":
    run()
