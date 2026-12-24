"""Real Chromium layout checks against the production build. No external APIs or credentials."""
import base64
import json
import os
import pathlib
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[2] / "dist"
VEHICLES = [
    {"vehicle_id": 1, "plate_number": "TEST-001", "make": "Toyota", "model": "RAV4", "year": 2022, "current_odometer": 48250, "status": "available", "assigned_driver_id": None},
    {"vehicle_id": 2, "plate_number": "TEST-002", "make": "Toyota", "model": "Land Cruiser", "year": 2023, "current_odometer": 123456, "status": "in use", "assigned_driver_id": "D-2", "firstname": "Sample", "lastname": "Driver"},
    {"vehicle_id": 3, "plate_number": "TEST-003", "make": "Nissan", "model": "Pickup", "year": 2021, "current_odometer": 60000, "status": "maintenance", "assigned_driver_id": None},
    {"vehicle_id": 4, "plate_number": "TEST-004", "make": "Toyota", "model": "Hilux", "year": 2020, "current_odometer": 90000, "status": "out of service", "assigned_driver_id": None},
    {"vehicle_id": 5, "plate_number": "TEST-005", "make": "Test", "model": "Unknown status example", "year": 2020, "current_odometer": 12000, "status": "unrecognized", "assigned_driver_id": None},
]
def accounts(status):
    return [{"employee_id": "TEST-" + status, "firstname": "Sample Employee", "lastname": "Long Name For Wrapping", "email": "sample.long.employee.address@example.test", "gender": "Female", "role": None if status == "pending" else "Driver", "status": status}]

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)
    def log_message(self, *_):
        pass
    def do_GET(self):
        path = urlsplit(self.path).path
        mock = {
            "/vehicles": {"success": True, "vehicles": VEHICLES},
            "/vehicles/approved-employees": {"success": True, "employees": [{"employee_id": "D-2", "firstname": "Sample", "lastname": "Driver"}, {"employee_id": "D-3", "firstname": "Other", "lastname": "Driver"}]},
            "/auth/me": {"success": True, "profile": {"firstname": "Sample Employee", "lastname": "Long Name For Wrapping", "role": {"Bearer layout-fleet":"Fleet Manager","Bearer layout-driver":"Driver","Bearer layout-finance":"Finance Manager"}.get(self.headers.get("Authorization"),"admin")}},
            "/accounts": {"success": True, "users": [user for status in ("pending","approved","deactivated","rejected") for user in accounts(status)]},
            "/get-pending-users": {"success": True, "users": accounts("pending")},
            "/get-all-users": {"success": True, "users": accounts("approved")},
            "/get-deactivated-users": {"success": True, "users": accounts("deactivated")},
            "/get-rejected-users": {"success": True, "users": accounts("rejected")},
            "/fuel-planning": {"success": True, "proposals": []},
            "/vehicles/1/maintenance": {"success": True, "maintenance_records": []},
            "/vehicles/4/maintenance": {"success": True, "maintenance_records": [{"maintenance_id": 41, "vehicle_id": 4, "status": "completed", "maintenance_type": "Sample scoped repair", "description": "Synthetic test history", "maintenance_date": "2026-11-20", "created_at": "2026-11-20T10:00:00Z", "odometer_reading": 90000, "cost": "15000", "ready_confirmed_at": "2026-11-21T10:00:00Z"}]},
        }
        if path in mock:
            data = json.dumps(mock[path]).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if path in ("/", "/login", "/create-account", "/admin", "/fleet-manager", "/driver", "/finance-manager"):
            self.path = "/index.html"
        super().do_GET()

def until(fn, label, timeout=12):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            if fn():
                return
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(.1)
    raise AssertionError("Timed out: " + label)


def assert_workspace_design(js,label,width):
    """Targeted AA palette checks and content-width sizing, not a full WCAG audit."""
    result=js("""
      const root=document.querySelector('.fmr-dashboard'),main=document.querySelector('#dashboard-main');
      if(!root||!main)return null;
      const style=getComputedStyle(root),v=k=>style.getPropertyValue(k).trim();
      const luminance=hex=>{
        // CSS minification may serialize the same opaque color in shorthand.
        if(/^#[0-9a-f]{3}$/i.test(hex))hex='#'+hex.slice(1).split('').map(c=>c+c).join('');
        if(!/^#[0-9a-f]{6}$/i.test(hex))throw Error('Expected opaque color token: '+hex);
        const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
        return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];};
      const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
      if(Math.abs(ratio('#fff','#000000')-21)>1e-9||ratio('#abc','#aabbcc')!==1)throw Error('Contrast calculator self-test failed');
      const pairs=[['--fmr-color-text','--fmr-color-background'],['--fmr-color-text-muted','--fmr-color-background'],['--fmr-color-text-muted','--fmr-color-surface-soft'],['--fmr-color-heading','--fmr-color-surface'],['--fmr-color-label','--fmr-color-surface'],['--fmr-color-on-primary','--fmr-workspace-primary'],['--fmr-color-on-primary','--fmr-workspace-primary-hover'],['--fmr-color-success','--fmr-color-success-bg'],['--fmr-color-warning','--fmr-color-warning-bg'],['--fmr-color-danger','--fmr-color-danger-bg'],['--fmr-workspace-nav-text','--fmr-color-navigation'],['--fmr-color-on-primary','--fmr-workspace-nav-selected']];
      const contrast=pairs.map(([a,b])=>[a,b,ratio(v(a),v(b))]);
      const gridRules=[['.fmr-operations .fleet-status-overview',240],['.fmr-operations__action-grid',224],['.fmr-driver__tabs',192],['.fmr-vehicle-profile__tabs',192],['.fmr-driver-own-grid',240],['.fmr-finance-grid',240]];
      const cramped=[];
      for(const [selector,min] of gridRules)for(const e of main.querySelectorAll(selector)){
        const s=getComputedStyle(e),available=e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight);
        const tracks=s.gridTemplateColumns.split(' ').map(parseFloat).filter(n=>Number.isFinite(n)&&n>0);
        if(available>0&&tracks.some(n=>n+2<Math.min(min,available)))cramped.push({selector,available,tracks});
      }
      const profile=root.querySelector('.fmr-dashboard__profile'),logout=root.querySelector('.fmr-logout');
      const p=profile.getBoundingClientRect(),l=logout.getBoundingClientRect();
      return {body:parseFloat(style.fontSize),line:parseFloat(style.lineHeight),contrast,
        controlBorder:ratio(v('--fmr-color-control-border'),v('--fmr-color-surface')),
        cramped, stacked: l.top>=p.bottom-1,
        inputs:[...main.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),select,textarea')].filter(e=>e.getBoundingClientRect().width>0&&!e.closest('dialog:not([open])')).every(e=>parseFloat(getComputedStyle(e).fontSize)>=16)};
    """)
    if result is None:
        return
    assert result["body"]>=16 and result["line"]>=24 and result["inputs"],(label,width,"typography",result)
    assert all(p[2]>=4.5 for p in result["contrast"]) and result["controlBorder"]>=3,(label,width,"contrast",result["contrast"])
    assert not result["cramped"],(label,width,"squeezed grid tracks",result["cramped"])
    if width<=480:
        assert result["stacked"],(label,width,"profile and logout must reflow",result)
    registers=js("""
      return [...document.querySelectorAll('.fmr-data-table--records')].map(e=>{
        const box=e.querySelector('.fmr-data-table__scroll'),row=e.querySelector('tbody tr'),cells=[...e.querySelectorAll('tbody td')];
        const stacked=e.clientWidth<=(e.dataset.density==='wide'?1024:960);
        const labels=cells.map(c=>c.querySelector('.fmr-data-table__field-label'));
        return {stacked,labels:labels.every(l=>!!l&&(getComputedStyle(l).display!=='none')===stacked),
          fits:box.scrollWidth<=box.clientWidth+2,
          cells:cells.every(c=>c.getBoundingClientRect().width>0),hasRow:!!row};
      });
    """)
    assert all(r["labels"] and r["fits"] and r["cells"] for r in registers),(label,width,"record register reflow",registers)




def assert_action_breakpoint(js,label,width):
    """Verify viewport policy and actual visible action layouts at the boundary."""
    result=js("""
      const root=document.querySelector('.fmr-dashboard'),main=document.querySelector('#dashboard-main');
      const viewportCompact=arguments[0]<=1157;
      const mainStyle=getComputedStyle(main),available=main.clientWidth-parseFloat(mainStyle.paddingLeft)-parseFloat(mainStyle.paddingRight);
      const compact=viewportCompact||available<=1088;
      const groups=[...main.querySelectorAll('.fmr-admin__toolbar,.fmr-fleet-refresh,.fmr-admin__actions,.fmr-driver-own-actions,.fmr-finance-actions,.fmr-document-actions,.fmr-financial-actions,.fmr-message-channels,.fmr-trip-lifecycle__tabs,.fmr-vehicle-profile__actions,.fmr-vehicle-status-filters,.vehicle-status-filters,.fmr-vehicle-dialog__actions,.fmr-maintenance-table__actions,.fmr-fuel__draft')];
      const rect=e=>e.getBoundingClientRect();
      const visible=e=>rect(e).width>0&&rect(e).height>0&&!e.closest('dialog:not([open])');
      const buttons=groups.flatMap(g=>[...g.children].filter(e=>e.matches('button')&&visible(e)).map(e=>[g,e]));
      const lists=[...main.querySelectorAll('.fmr-workspace-actions li > button')].filter(visible);
      return {policy:getComputedStyle(root).getPropertyValue('--fmr-action-reflow').trim(),
        fits:buttons.every(([g,e])=>{const a=rect(g),b=rect(e),l=e.querySelector('.fmr-button__label');return b.left>=a.left-1&&b.right<=a.right+1&&b.height>=44&&e.scrollWidth<=e.clientWidth+2&&(!l||l.scrollWidth<=l.clientWidth+2);}),
        flex:!compact||buttons.every(([,e])=>getComputedStyle(e).flexBasis==='208px'),
        list:lists.every(e=>{const r=rect(e),p=rect(e.previousElementSibling),li=rect(e.parentElement),narrow=viewportCompact||e.closest('.fmr-workspace-actions').clientWidth<=768;return r.height>=44&&r.left>=li.left-1&&r.right<=li.right+1&&(!narrow||r.top>=p.bottom-1);}),
        count:buttons.length+lists.length};
    """,width)
    assert result["policy"]==("1" if width<=1157 else "0") and result["fits"] and result["flex"] and result["list"],(label,width,"action breakpoint",result)
    print("ACTION_BREAKPOINT_PASS",label,width,result["count"],flush=True)


def assert_admin_scroll(js,cdp,label,expect_nav_overflow):
    """Use real wheel input and focus against an authenticated Administrator shell."""
    js("window.scrollTo(0,0)")
    state=js("""
      const main=document.querySelector('#dashboard-main'),side=document.querySelector('.fmr-dashboard__sidebar'),rail=side.querySelector('.fmr-dashboard__sidebar-inner'),nav=rail.querySelector('.fmr-dashboard__sidebar-nav'),toggle=rail.querySelector('.fmr-dashboard__sidebar-toggle');
      nav.scrollTop=0;
      const m=main.getBoundingClientRect(),s=side.getBoundingClientRect(),n=nav.getBoundingClientRect(),r=rail.getBoundingClientRect(),t=toggle.getBoundingClientRect();
      const point=(x,y)=>({x:Math.round(x),y:Math.round(y)});
      return {main:point(m.left+m.width/2,Math.max(m.top+8,Math.min(innerHeight-20,m.top+80))),
        nav:point(n.left+n.width/2,Math.min(n.bottom-5,innerHeight-12)),
        navRange:nav.scrollHeight-nav.clientHeight,pageRange:document.scrollingElement.scrollHeight-innerHeight,
        gap:m.left-s.right,mainOverflow:getComputedStyle(main).overflowY,railOverflow:getComputedStyle(rail).overflowY,
        navOverflow:getComputedStyle(nav).overflowY,toggleVisible:t.top>=0&&t.bottom<=innerHeight&&t.bottom<=n.top+1,
        railFits:r.height<=innerHeight-23,navWidthFits:nav.scrollWidth<=nav.clientWidth+1};
    """)
    assert state["mainOverflow"]=="visible" and state["railOverflow"]=="visible" and state["navOverflow"]=="auto",(label,state)
    assert abs(state["gap"])<=1 and state["toggleVisible"] and state["railFits"] and state["navWidthFits"],(label,state)
    assert state["pageRange"]>80 and (state["navRange"]>2)==expect_nav_overflow,(label,state)
    def wheel(point,dy):
        cdp("Input.dispatchMouseEvent",{"type":"mouseWheel","x":point["x"],"y":point["y"],"deltaX":0,"deltaY":dy})
    if expect_nav_overflow:
        assert js("const e=document.elementFromPoint(arguments[0],arguments[1]);return !!e?.closest('.fmr-dashboard__sidebar-nav')",state["nav"]["x"],state["nav"]["y"]),(label,"nav hit target")
        wheel(state["nav"],max(1,min(30,state["navRange"]//2)))
        until(lambda:js("return document.querySelector('.fmr-dashboard__sidebar-nav').scrollTop>0"),label+" actual navigation wheel")
        assert js("return scrollY<=1"),(label,"navigation wheel moved the document")
        focused=js("""
          const n=document.querySelector('.fmr-dashboard__sidebar-nav'),b=[...n.querySelectorAll('button')].at(-1);
          b.focus();const r=b.getBoundingClientRect(),a=n.getBoundingClientRect(),t=document.querySelector('.fmr-dashboard__sidebar-toggle').getBoundingClientRect();
          return document.activeElement===b&&r.bottom<=a.bottom+1&&r.top>=a.top-1&&t.top>=0&&t.bottom<=innerHeight;
        """)
        assert focused,(label,"last navigation control and collapse button reachable")
        js("document.querySelector('.fmr-dashboard__sidebar-toggle').focus();window.scrollTo(0,0)")
    else:
        assert js("const e=document.elementFromPoint(arguments[0],arguments[1]);return !!e?.closest('.fmr-dashboard__sidebar-nav')",state["nav"]["x"],state["nav"]["y"]),(label,"nav hit target")
        wheel(state["nav"],80)
        until(lambda:js("return scrollY>0"),label+" nonoverflowing sidebar wheel reaches document")
        js("window.scrollTo(0,0)")
    assert js("const e=document.elementFromPoint(arguments[0],arguments[1]);return !!e?.closest('#dashboard-main')",state["main"]["x"],state["main"]["y"]),(label,"main hit target")
    wheel(state["main"],100)
    until(lambda:js("return scrollY>0"),label+" actual main wheel")
    assert js("return document.querySelector('#dashboard-main').scrollTop===0"),(label,"nested main scroll")
    # Verify sticky geometry after the page moves beyond the header, with
    # the sidebar constrained to its own column near the document end.
    sticky=js("""
      const side=document.querySelector('.fmr-dashboard__sidebar'),rail=side.querySelector('.fmr-dashboard__sidebar-inner');
      window.scrollTo(0,Math.min(document.scrollingElement.scrollHeight-innerHeight,scrollY+side.getBoundingClientRect().top+48));
      const s=side.getBoundingClientRect(),r=rail.getBoundingClientRect();
      const expected=Math.min(Math.max(s.top,12),s.bottom-r.height);
      return getComputedStyle(rail).position==='sticky'&&Math.abs(r.top-expected)<=2;
    """)
    assert sticky,(label,"sticky rail not constrained to sidebar")
    js("window.scrollTo(0,document.scrollingElement.scrollHeight)")
    assert js("""
      const f=document.querySelector('footer[aria-label="Product ownership"]').getBoundingClientRect();
      return f.top>=0&&f.bottom<=innerHeight+1;
    """),(label,"footer unreachable")
    js("window.scrollTo(0,0);document.querySelector('.fmr-dashboard__sidebar-nav').scrollTop=0")
    print("ADM02_ADMIN_SCROLL_PASS",label,flush=True)


def assert_admin_mobile_scroll(js,cdp,label):
    js("window.scrollTo(0,0)")
    state=js("""
      const m=document.querySelector('#dashboard-main'),r=m.getBoundingClientRect();
      return {range:document.scrollingElement.scrollHeight-innerHeight,overflow:getComputedStyle(m).overflowY,
        x:Math.round(r.left+Math.max(6,parseFloat(getComputedStyle(m).paddingLeft)/2)),
        y:Math.round(Math.min(innerHeight-24,r.bottom-12)),mainTop:Math.max(0,r.top),
        sidebar:!!document.querySelector('.fmr-dashboard__sidebar')};
    """)
    assert state["range"]>80 and state["overflow"]=="visible" and not state["sidebar"],(label,state)
    # Device metrics alone do not enable touch. Earlier legacy hover checks
    # explicitly disable it, so configure and verify the input precondition.
    cdp("Emulation.setTouchEmulationEnabled",{"enabled":True,"maxTouchPoints":1})
    try:
        assert js("return navigator.maxTouchPoints>0"),(label,"touch emulation inactive")
        distance=min(160,int(state["y"]-state["mainTop"]-12))
        assert distance>=70,(label,"insufficient visible swipe region",state)
        assert js("return !!document.elementFromPoint(arguments[0],arguments[1])?.closest('#dashboard-main')",state["x"],state["y"]),(label,"touch hit target",state)
        # Send an actual upward finger swipe rather than the synthetic
        # gesture helper, which timed out with touch emulation enabled.
        def touch(kind,y=None):
            points=[] if y is None else [{"x":state["x"],"y":y,"id":0}]
            cdp("Input.dispatchTouchEvent",{"type":kind,"touchPoints":points})
        touch("touchStart",state["y"])
        try:
            for step in range(1,9):
                touch("touchMove",state["y"]-round(distance*step/8))
                time.sleep(.04)
            time.sleep(.15)  # End the finger motion without a fling.
        finally:
            touch("touchEnd")
        until(lambda:js("return scrollY>0"),label+" mobile document scroll")
    finally:
        cdp("Emulation.setTouchEmulationEnabled",{"enabled":False})
    assert js("return document.querySelector('#dashboard-main').scrollTop===0"),(label,"nested mobile scroll")
    js("window.scrollTo(0,document.scrollingElement.scrollHeight)")
    assert js("return document.querySelector('footer[aria-label=\"Product ownership\"]').getBoundingClientRect().bottom<=innerHeight+1"),(label,"mobile footer unreachable")
    js("window.scrollTo(0,0)")
    print("ADM02_ADMIN_MOBILE_SCROLL_PASS",label,flush=True)


def capture_record_preview(js,cdp,directory,name,selector):
    """Capture the complete selected synthetic record/register, not just viewport top."""
    if not directory:
        return
    until(lambda:js("return document.fonts.status==='loaded'"),"record fonts loaded")
    clip=js("""
      const el=document.querySelector(arguments[0]);
      if(!el||!document.querySelector('#dashboard-main')||document.querySelector('input[type=password]'))return null;
      el.scrollIntoView({block:'start'});
      const r=el.getBoundingClientRect();
      // Include adjacent page background on desktop Admin captures so a
      // cropped image cannot be mistaken for an edge-to-edge control.
      const context=el.closest('.fmr-admin')&&innerWidth>=1157?8:0;
      const x=Math.max(0,Math.floor(r.left+scrollX)-context),y=Math.max(0,Math.floor(r.top+scrollY)-context);
      return {x,y,width:Math.min(document.documentElement.scrollWidth,Math.ceil(r.right+scrollX)+context)-x,height:Math.ceil(r.bottom+scrollY)+context-y,scale:1};
    """,selector)
    assert clip and clip["width"]>0 and 0<clip["height"]<=10000,(name,"invalid screenshot bounds",clip)
    target=pathlib.Path(directory)
    target.mkdir(parents=True,exist_ok=True)
    shot=cdp("Page.captureScreenshot",{"format":"png","captureBeyondViewport":True,"clip":clip})
    (target/(name+".png")).write_bytes(base64.b64decode(shot["data"],validate=True))

def run():
    assert (ROOT / "index.html").is_file(), "Build frontend first"
    driver = shutil.which("chromedriver")
    if not driver and os.environ.get("CHROMEWEBDRIVER"):
        candidate = pathlib.Path(os.environ["CHROMEWEBDRIVER"])
        driver = str(candidate / "chromedriver" if candidate.is_dir() else candidate)
    chrome = shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    assert driver and chrome, "Chrome and matching ChromeDriver are required"
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    # Bind a loopback-only WebDriver port selected by the OS.
    import socket
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    process = subprocess.Popen([driver, f"--port={port}", "--allowed-ips=127.0.0.1"], stdout=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"
    session = None
    def request(method, path, data=None, timeout=20):
        req = urllib.request.Request(base + path, data=None if data is None else json.dumps(data).encode(), headers={"Content-Type":"application/json"}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                return json.load(response)["value"]
        except urllib.error.HTTPError as error:
            raise AssertionError(error.read().decode()) from error
    try:
        until(lambda: request("GET","/status").get("ready"), "ChromeDriver ready")
        print("CHROMIUM_STARTUP", subprocess.check_output([chrome,"--version"],text=True).strip(), subprocess.check_output([driver,"--version"],text=True).strip(),flush=True)
        result = request("POST","/session",{"capabilities":{"alwaysMatch":{"browserName":"chrome","goog:chromeOptions":{"binary":chrome,"args":["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]}}}},timeout=60)
        session = result["sessionId"]
        prefix = "/session/" + session
        def command(path,data):
            return request("POST",prefix+path,data)
        def js(source,*args):
            return command("/execute/sync",{"script":source,"args":list(args)})
        def cdp(cmd,params):
            return command("/goog/cdp/execute",{"cmd":cmd,"params":params})
        def viewport(w,h,mobile):
            cdp("Emulation.setDeviceMetricsOverride",{"width":w,"height":h,"deviceScaleFactor":1,"mobile":mobile,"screenWidth":w,"screenHeight":h})
            cdp("Emulation.setEmulatedMedia",{"features":[{"name":"prefers-reduced-motion","value":"reduce"}]})
        def page(path,selector):
            command("/url",{"url":origin+path})
            until(lambda:js("return !!document.querySelector(arguments[0])",selector),path+" loaded")
        def click_label(selector,label):
            ok=js("const el=[...document.querySelectorAll(arguments[0])].find(e=>e.textContent.trim().startsWith(arguments[1])); if(!el)return false; el.scrollIntoView({block:'center'}); el.focus(); el.click();return true;",selector,label)
            assert ok,label+" not found"
        def measure(label,width):
            result=js("""
            const w=document.documentElement.clientWidth;
            const rect=e=>e.getBoundingClientRect();
            const offenders=[...document.querySelectorAll('main button:not(.fmr-data-table__scroll button),main input:not([type=radio]):not([type=checkbox]):not(.fmr-data-table__scroll input),main select:not(.fmr-data-table__scroll select),main textarea:not(.fmr-data-table__scroll textarea), .fmr-vehicle-card,.fmr-admin__account,.fmr-auth-panel')]
              .filter(e=>rect(e).width>0 && (rect(e).left < -1 || rect(e).right > w+1))
              .map(e=>({tag:e.tagName,label:(e.textContent||e.getAttribute('name')||'').trim().slice(0,50),left:rect(e).left,right:rect(e).right}));
            const footer=document.querySelector('footer[aria-label="Product ownership"]');
            const main=document.querySelector('main');
            return {viewport:window.innerWidth,width:w,scroll:document.documentElement.scrollWidth,offenders,footerAfter:!!footer&&!!main&&rect(footer).top>=rect(main).bottom-1};
            """)
            assert result["viewport"] == width, (label,"viewport",result)
            assert result["scroll"] <= result["width"]+1 and not result["offenders"], (label,"overflow",result)
            assert result["footerAfter"],(label,"footer overlap",result)
            assert_workspace_design(js,label,width)
            print("PASS",label,width,json.dumps(result),flush=True)
        sizes=[(320,568,True),(360,800,True),(390,844,True),(430,932,True),(844,390,True),(768,1024,False),(1024,768,False),(1157,768,False),(1280,800,False),(1366,768,False),(1440,900,False),(1920,1080,False),(2560,1440,False)]
        for w,h,mobile in sizes:
            viewport(w,h,mobile)
            for path in ("/login","/create-account"):
                page(path,".fmr-auth-panel form")
                measure(path,w)
                assert js("""
                  const footers=document.querySelectorAll('footer[aria-label="Product ownership"]');
                  const notice=footers[0]?.querySelector('.fmr-copyright-footer__notice');
                  if(footers.length!==1 || !notice || notice.textContent.trim()!=='© 2026 Habiyaremye Mustakim. All rights reserved.') return false;
                  const style=getComputedStyle(notice), rect=notice.getBoundingClientRect();
                  return style.visibility==='visible' && style.display!=='none' && rect.width>0 && rect.height>0 &&
                    rect.left>=-1 && rect.right<=document.documentElement.clientWidth+1;
                """), (path,w,"copyright notice missing or not visible")
                screenshot_dir = os.environ.get("FMR_AUTH_SCREENSHOT_DIR")
                if screenshot_dir and w in (320,390,430,844,1157,1280,1366,1440,1920,2560):
                    js("window.scrollTo(0,0)")
                    until(lambda: js("return document.fonts.status === 'loaded'"), "authentication fonts loaded")
                    assert js("return [...document.querySelectorAll('.fmr-auth-panel input')].every(e=>['radio','checkbox'].includes(e.type)?!e.checked:!e.value)"), "Only empty authentication forms may be captured"
                    # Include the footer even when registration needs vertical scrolling.
                    height = js("return Math.max(window.innerHeight, document.documentElement.scrollHeight)")
                    shot = cdp("Page.captureScreenshot", {"format":"png","captureBeyondViewport":True,
                        "clip":{"x":0,"y":0,"width":w,"height":height,"scale":1}})["data"]
                    directory = pathlib.Path(screenshot_dir)
                    directory.mkdir(parents=True, exist_ok=True)
                    (directory / f"{path[1:]}-{w}x{h}.png").write_bytes(base64.b64decode(shot, validate=True))
                checks=js("""
                const form=document.querySelector('.fmr-auth-panel form'), panel=document.querySelector('.fmr-auth-panel'), brand=document.querySelector('.fmr-auth-brand');
                const controls=[...form.querySelectorAll('input:not([type=radio]),button')];
                return {minHeight:Math.min(...controls.map(e=>e.getBoundingClientRect().height)),
                  headingFont:parseFloat(getComputedStyle(panel.querySelector('h1')).fontSize),
                  labelFont:parseFloat(getComputedStyle(form.querySelector('.fmr-field__label')).fontSize),
                  submitFont:parseFloat(getComputedStyle(form.querySelector('button[type=submit]')).fontSize),
                  minFont:Math.min(...[...form.querySelectorAll('input:not([type=radio])')].map(e=>parseFloat(getComputedStyle(e).fontSize))),
                  order:brand.getBoundingClientRect().bottom<=panel.getBoundingClientRect().top+1,
                  beside:brand.getBoundingClientRect().right<=panel.getBoundingClientRect().left,
                  staticBrand:!brand.querySelector('button,a,input') && !document.querySelector('.fmr-auth-explore,.fmr-auth-features'),
                  icons:form.querySelectorAll('.fmr-field__label-icon svg').length,
                  motion:getComputedStyle(panel).animationName,
                  brandHeight:document.querySelector('.fmr-auth-brand').getBoundingClientRect().height,
                  formTop:form.getBoundingClientRect().top,
                  submitBottom:form.querySelector('button[type=submit]').getBoundingClientRect().bottom,
                  legendAligned:(()=>{const icon=document.querySelector(".fmr-registration-gender__legend svg"), label=document.querySelector(".fmr-registration-gender__legend > span"); if(!icon||!label)return true;const a=icon.getBoundingClientRect(), b=label.getBoundingClientRect();return Math.abs((a.top+a.bottom-b.top-b.bottom)/2)<=2;})(),
                  names:document.querySelector('.fmr-registration-names')?getComputedStyle(document.querySelector('.fmr-registration-names')).gridTemplateColumns:null};
                """)
                assert checks["minHeight"]>=44 and checks["minFont"]>=16 and checks["motion"]=="none",(path,w,checks)
                assert checks["icons"] >= (6 if path=="/create-account" else 2),(path,w,checks)
                assert checks["legendAligned"],(path,w,"gender legend icon alignment",checks)
                assert checks["staticBrand"], (path,w,"authentication brand must remain static",checks)
                if w<=600:
                    assert checks["headingFont"]==24 and checks["labelFont"]>=(14 if path=="/login" else 13) and checks["submitFont"]>=(16 if path=="/login" else 14),(path,w,"phone typography",checks)
                if w>=1024:
                    assert checks["headingFont"]>=28 and checks["labelFont"]==14 and checks["submitFont"]==16,(path,w,"desktop typography preserved",checks)
                if w<=880:
                    assert checks["order"], (path,w,"brand must precede form")
                    assert checks["brandHeight"]<=85 and checks["formTop"]<=240,(path,w,"mobile composition",checks)
                    if path=="/login" and h>=568:
                        assert checks["submitBottom"]<=h,(path,w,"primary action below first viewport",checks)
                else:
                    assert checks["beside"], (path,w,"brand must be beside form",checks)
                if path=="/create-account" and w<=430:
                    assert len(checks["names"].split())==1,(path,w,"name columns",checks)
                if path=="/login":
                    click_label(".fmr-login-options button","Forgot password?")
                    until(lambda:js("return !document.querySelector('#password-recovery').hidden"),"recovery expanded")
                    click_label(".fmr-login-options button","Forgot password?")
                    until(lambda:js("return document.querySelector('#password-recovery').hidden"),"recovery collapsed")
                    click_label(".fmr-login-options button","Show password")
                    until(lambda:js("return document.querySelector('input[name=password]').type==='text'"),"show password")
                    click_label(".fmr-login-options button","Hide password")
                    until(lambda:js("return document.querySelector('input[name=password]').type==='password'"),"hide password")
        for w,h,mobile in [(320,568,True),(390,844,True),(768,1024,False),(1157,768,False),(1280,800,False),(1366,768,False),(1440,900,False)]:
            viewport(w,h,mobile)
            for path,role,token,views in [
                ("/admin","admin","layout-admin",["Pending users","Approved accounts","Deactivated accounts","Rejected accounts","Overview"]),
                ("/fleet-manager","Fleet Manager","layout-fleet",["Overview","Trips","Communications","Vehicles","Drivers","Documents","Add Vehicle","Maintenance","Fuel Planning","Financial Requests"]),
            ]:
                if path!="/admin" and w in (1157,1280):
                    continue
                page("/login",".fmr-login-form")
                js("sessionStorage.setItem('role',arguments[0]);sessionStorage.setItem('token',arguments[1]);",role,token)
                page(path,".fmr-dashboard__header")
                until(lambda:js("return document.querySelector('.fmr-dashboard__profile-name')?.textContent.includes('Sample Employee')"),"profile")
                if path=="/fleet-manager":
                    until(lambda:js("return !!document.querySelector('.fleet-status-overview')"),"fleet data")
                    assert js("return [...document.querySelectorAll('.fleet-status-overview .fmr-stat-card__value')].map(e=>e.textContent.trim()).join(',')==='5,1,1,1,1,20%'"),"overview metrics"
                    measure(path+" / command centre",w)

                    js("document.querySelector('[aria-label=\"View available\"]').click()")
                    until(lambda:js("return document.querySelector('.vehicle-search-results')?.textContent.includes('Showing 1 of 5') && document.querySelector('.vehicle-filter-button[aria-pressed=true]')?.textContent.includes('Available')"),"overview status drill-down")
                    measure(path+" / overview filter",w)
                    if w<1024:
                        click_label(".fmr-dashboard__menu-toggle","Menu")
                        until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                    click_label(".fmr-dashboard__navigation button","Overview")
                    until(lambda:js("return !!document.querySelector('.fmr-operations')"),"overview restored")
                    js("document.querySelector('[aria-label=\"View TEST-004\"]').click()")
                    until(lambda:js("return document.querySelector('.fmr-vehicle-profile')?.dataset.vehicleId==='4'"),"attention vehicle profile opened")
                    assert js("return !document.querySelector('.fmr-vehicle-profile').textContent.includes('TEST-001') && !document.querySelector('.vehicle-search-results')"),"vehicle scope"
                    measure(path+" / vehicle profile",w)
                    for tab in ("Documents","Assignments","Maintenance","Fuel records","Trips","GPS tracking"):
                        click_label(".fmr-vehicle-profile__tabs button",tab)
                        until(lambda:js("return document.querySelector('.fmr-vehicle-profile__tabs button[aria-pressed=true]')?.textContent.trim()===arguments[0]",tab),tab)
                        if tab=="Documents":
                            assert js("return document.querySelector('[data-document-owner]').dataset.documentOwner==='4' && !!document.querySelector('input[type=file]') && [...document.querySelectorAll('.fmr-vehicle-profile button')].some(b=>b.disabled&&b.textContent.includes('Upload unavailable'))"),"document scope"
                        if tab=="Maintenance":
                            until(lambda:js("return document.querySelector('.fmr-vehicle-profile table[aria-label=\"Maintenance history\"]')?.textContent.includes('Sample scoped repair')"),"scoped history")
                        measure(path+" / profile "+tab,w)
                    click_label(".fmr-vehicle-profile__tabs button","Maintenance")
                    until(lambda:js("return document.querySelector('.fmr-vehicle-profile table[aria-label=\"Maintenance history\"]')?.textContent.includes('Sample scoped repair')"),"scoped history restored")
                    click_label(".fmr-vehicle-profile__section button","Manage this vehicle")
                    until(lambda:js("return document.querySelector('#maintenance-vehicle')?.value==='4'"),"maintenance handoff")
                    measure(path+" / profile maintenance handoff",w)
                    if w<1024:
                        click_label(".fmr-dashboard__menu-toggle","Menu")
                        until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                    click_label(".fmr-dashboard__navigation button","Overview")
                    until(lambda:js("return !!document.querySelector('.fmr-operations')"),"overview restored")
                    click_label(".fmr-operations__action-grid button","Prepare fuel budget")
                    until(lambda:js("return !!document.querySelector('.fmr-fuel__form .fmr-data-table tbody tr')"),"quick action")
                    measure(path+" / quick action",w)
                    if w<1024:
                        click_label(".fmr-dashboard__menu-toggle","Menu")
                        until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                    click_label(".fmr-dashboard__navigation button","Drivers")
                    until(lambda:js("return document.querySelector('.fmr-driver-directory')?.textContent.includes('Showing 2 of 2')"),"approved driver directory")
                    measure(path+" / driver directory",w)
                    js("const e=document.querySelector('.fmr-driver__toolbar input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'D-2');e.dispatchEvent(new Event('input',{bubbles:true}));")
                    until(lambda:js("return document.querySelector('.fmr-driver-directory')?.textContent.includes('Showing 1 of 2')"),"driver search")
                    js("document.querySelector('[aria-label=\"Open driver D-2\"]').click()")
                    until(lambda:js("return document.querySelector('.fmr-driver-profile')?.dataset.driverId==='D-2'"),"driver profile")
                    assert js("return document.querySelector('.fmr-driver-profile').textContent.includes('TEST-002') && !document.querySelector('.fmr-driver-profile').textContent.includes('TEST-001') && !document.querySelector('.fmr-driver-profile').textContent.includes('Other Driver')"),"driver record scope"
                    measure(path+" / driver profile",w)
                    for tab in ("Driving licence","Documents","Assignments","Trips","Messages","Incidents"):
                        click_label(".fmr-driver__tabs button",tab)
                        until(lambda:js("return document.querySelector('.fmr-driver__tabs button[aria-pressed=true]')?.textContent.trim()===arguments[0]",tab),tab)
                        if tab=="Documents":
                            assert js("return document.querySelector('[data-driver-document-owner]').dataset.driverDocumentOwner==='D-2'"),"driver document scope"
                        measure(path+" / driver "+tab,w)
                    click_label(".fmr-driver__tabs button","Assignments")
                    js("document.querySelector('[aria-label=\"Open vehicle TEST-002\"]').click()")
                    until(lambda:js("return document.querySelector('.fmr-vehicle-profile')?.dataset.vehicleId==='2'"),"driver-to-vehicle navigation")
                    assert js("return !document.querySelector('.fmr-driver-profile') && !document.querySelector('[data-driver-document-owner]')"),"private document separation"
                    measure(path+" / driver-to-vehicle",w)
                    click_label(".fmr-vehicle-profile__section button","Open driver profile")
                    until(lambda:js("return document.querySelector('.fmr-driver-profile')?.dataset.driverId==='D-2'"),"vehicle-to-driver navigation")
                    measure(path+" / vehicle-to-driver",w)
                else:
                    until(lambda:js("return document.querySelector('[data-overview-total]')?.textContent==='4'"),"account overview data")
                if path=="/fleet-manager" and w>=1024:
                    click_label(".fmr-dashboard__sidebar-toggle","Collapse")
                    until(lambda:js("return document.querySelector('.fmr-dashboard--workspace').dataset.sidebarCollapsed==='true'"),"sidebar collapsed")
                    measure(path+" / collapsed sidebar",w)
                    click_label(".fmr-dashboard__sidebar-toggle","Expand")
                    until(lambda:js("return document.querySelector('.fmr-dashboard--workspace').dataset.sidebarCollapsed==='false'"),"sidebar expanded")
                if path=="/fleet-manager" and w<1024:
                    click_label(".fmr-dashboard__menu-toggle","Menu")
                    until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                    # Native Escape dismissal, then test return focus and reopen.
                    cdp("Input.dispatchKeyEvent",{"type":"keyDown","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    cdp("Input.dispatchKeyEvent",{"type":"keyUp","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    until(lambda:js("return !document.querySelector('.fmr-workspace-drawer') && document.activeElement?.classList.contains('fmr-dashboard__menu-toggle')"),"drawer dismissed and focus restored")
                for view in views:
                    if w<1024:
                        click_label(".fmr-dashboard__menu-toggle","Menu")
                        until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                        measure(path+" / menu",w)
                    click_label(".fmr-dashboard__navigation button",view)
                    until(lambda:js("return document.querySelector('.fmr-dashboard__breadcrumb strong')?.textContent===arguments[0] && !document.querySelector('.fmr-workspace-drawer')",view),view)
                    if view=="Trips":
                        until(lambda:js("return !!document.querySelector('.fmr-trip-workspace') && document.querySelector('#trip-driverId')?.options.length===3"),"trip planning resources")
                        assert js("return document.querySelector('#trip-vehicleId').options.length===3 && [...document.querySelectorAll('.fmr-trip-workspace button')].some(b=>b.disabled&&b.textContent.includes('Submit trip unavailable'))"),"trip planning safety"
                    if view=="Trips":
                        for stage in ("Authorization","Scheduling and dispatch","Trip execution","Completion","Reconciliation","Trip history"):
                            click_label(".fmr-trip-lifecycle__tabs button",stage)
                            until(lambda:js("return document.querySelector('.fmr-trip-lifecycle__tabs button[aria-pressed=true]')?.textContent.trim()===arguments[0]",stage),stage)
                            assert js("return document.querySelector('.fmr-trip-lifecycle__section').textContent.includes('Not retrieved') && document.querySelector('.fmr-trip-lifecycle__section button').disabled"),"unconnected trip lifecycle safety"
                            measure(path+" / trip "+stage,w)
                    if view=="Documents":
                        until(lambda:js("return !!document.querySelector('#document-owner')"),"document directory")
                        js("const s=document.querySelector('#document-owner');s.value='1';s.dispatchEvent(new Event('change',{bubbles:true}));")
                        until(lambda:js("return document.querySelector('[data-document-owner]')?.dataset.documentOwner==='1'"),"vehicle document selection")
                        measure(path+" / vehicle documents",w)
                        click_label(".fmr-document-actions button","Driver documents")
                        until(lambda:js("return document.querySelector('#document-owner')?.options.length===3"),"driver document owners")
                        js("const s=document.querySelector('#document-owner');s.value='D-2';s.dispatchEvent(new Event('change',{bubbles:true}));")
                        until(lambda:js("return document.querySelector('[data-driver-document-owner]')?.dataset.driverDocumentOwner==='D-2'"),"driver document selection")
                        assert js("return !document.querySelector('[data-document-owner]') && !document.querySelector('input[type=file]')"),"document ownership separation"
                    if view=="Communications":
                        until(lambda:js("return document.querySelector('.fmr-message-recipient')?.options.length===3"),"communication recipients")
                        measure(path+" / driver communication",w)
                        click_label(".fmr-message-channels button","Finance")
                        until(lambda:js("return document.querySelector('.fmr-message-composer').textContent.includes('Individual account routing is not connected') && !document.querySelector('.fmr-message-recipient')"),"finance channel separation")
                        assert js("return [...document.querySelectorAll('.fmr-message-composer button')].some(b=>b.disabled&&b.textContent.includes('Send message unavailable'))"),"no unsupported sending"
                    if view=="Financial Requests":
                        until(lambda:js("return !!document.querySelector('.fmr-financial-workspace') && !document.querySelector('.fmr-financial-workspace').textContent.includes('Loading fuel proposals')"),"financial requests")
                        assert js("return document.querySelector('#financial-vehicle').required && [...document.querySelectorAll('.fmr-financial-workspace button')].some(b=>b.disabled&&b.textContent.includes('Submit financial request unavailable'))"),"financial request guard"
                        js("const s=document.querySelector('#financial-category');s.value='Other';s.dispatchEvent(new Event('change',{bubbles:true}));")
                        until(lambda:js("return !document.querySelector('#financial-vehicle').required"),"optional vehicle for other expenditure")
                    if view=="Drivers":
                        until(lambda:js("return document.querySelector('.fmr-driver-directory')?.textContent.includes('Showing 2 of 2')"),"driver records")
                    if view=="Vehicles":
                        until(lambda:js("return !!document.querySelector('table[aria-label=\"Vehicle directory\"] tbody tr')"),"vehicle table")
                    if view=="Fuel Planning":
                        until(lambda:js("return !!document.querySelector('.fmr-fuel__form .fmr-data-table tbody tr')"),"fuel table")
                    if view=="Maintenance":
                        until(lambda:js("return !!document.querySelector('#maintenance-vehicle')"),"maintenance selector")
                        js("const s=document.querySelector('#maintenance-vehicle');s.value='1';s.dispatchEvent(new Event('change',{bubbles:true}));")
                        until(lambda:js("return !!document.querySelector('.fmr-maintenance__start')"),"maintenance form")
                        assert js("return document.querySelector('[data-authorization-vehicle]')?.dataset.authorizationVehicle==='1' && [...document.querySelectorAll('.fmr-maintenance__authorization button')].some(b=>b.disabled&&b.textContent.includes('Start authorized work unavailable'))"),"maintenance authorization guard"
                        measure(path+" / maintenance authorization",w)
                        click_label(".fmr-maintenance__authorization button","Prepare maintenance budget")
                        until(lambda:js("return document.querySelector('#financial-vehicle')?.value==='1'"),"maintenance budget handoff")
                    measure(path+" / "+view,w)
                    if w==1366:
                        assert_action_breakpoint(js,path+" / "+view,w)
                    if path=="/admin" and view=="Overview":
                        until(lambda:js("return document.querySelector('[data-overview-total]')?.textContent==='4'"),"overview counts")
                        assert js("return [...document.querySelectorAll('.fmr-admin__overview .fmr-stat-card__value')].map(e=>e.textContent.trim()).join(',')==='1,1,1,1,1,0,0'"),"admin overview fixture metrics"
                        assert js("return document.querySelectorAll('main').length===1 && document.querySelector('main').id==='dashboard-main'"),"single resolved main landmark"
                        assert js("return [...document.querySelectorAll('.fmr-admin__metric-detail button')].length===7&&[...document.querySelectorAll('.fmr-admin__metric-detail button')].every(b=>!b.disabled&&b.getBoundingClientRect().height>=44&&b.scrollWidth<=b.clientWidth+1)"),"overview shortcut fit"
                        if w in (390,1157,1280,1366,1440):
                            capture_record_preview(js,cdp,os.environ.get("FMR_DASHBOARD_SCREENSHOT_DIR"),f"admin-overview-{w}",".fmr-admin__overview")
                        if w in (390,1366):
                            for label,destination,filter_value in [("Review requests","Pending users",None),("View approved","Approved accounts","all"),("View deactivated","Deactivated accounts","all"),("View rejected","Rejected accounts","all"),("View drivers","Approved accounts","Driver"),("View fleet managers","Approved accounts","Fleet Manager"),("View finance managers","Approved accounts","Finance Manager")]:
                                click_label(".fmr-admin__metric-detail button",label)
                                until(lambda:js("return document.querySelector('.fmr-dashboard__breadcrumb strong')?.textContent===arguments[0] && !!document.querySelector('.fmr-admin__filters')",destination),"overview destination")
                                if filter_value is not None:
                                    assert js("return document.querySelector('.fmr-admin__filters select').value===arguments[0]",filter_value),(label,"role drilldown")
                                if filter_value in ("Fleet Manager","Finance Manager"):
                                    assert js("return document.querySelector('.fmr-admin__section').textContent.includes('No matching accounts')"),"zero count drilldown"
                                if w<1024:
                                    click_label(".fmr-dashboard__menu-toggle","Menu")
                                    until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                                click_label(".fmr-dashboard__navigation button","Overview")
                                until(lambda:js("return document.querySelector('[data-overview-total]')?.textContent==='4'"),"overview restored")
                        if w in (390,1366):
                            click_label(".fmr-admin__overview-total button","View all employees")
                            until(lambda:js("return [...document.querySelectorAll('.fmr-admin__section h2')].some(e=>e.textContent.trim()==='All employees'&&e.getBoundingClientRect().height>0)"),"all employee navigation")
                            until(lambda:js("return document.querySelector('.fmr-admin__muted[role=status]')?.textContent.includes('4 of 4 accounts')"),"all employee count")
                            assert js("return !![...document.querySelectorAll('select')].find(e=>[...e.options].some(o=>o.textContent==='All statuses'))"),"all employee status filter"
                            if w<1024:
                                click_label(".fmr-dashboard__menu-toggle","Menu")
                                until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"drawer opened")
                            click_label(".fmr-dashboard__navigation button","Overview")
                            until(lambda:js("return document.querySelector('[data-overview-total]')?.textContent==='4'"),"overview restored from all employees")
                        print("ADMIN_OVERVIEW_PASS",w,flush=True)
                    if path=="/admin" and view!="Overview":
                        key={"Pending users":"pending","Approved accounts":"approved","Deactivated accounts":"deactivated","Rejected accounts":"rejected"}[view]
                        until(lambda:js("return !!document.querySelector('.fmr-data-table--records tbody tr .fmr-admin__row-actions')"),"account register loaded")
                        actions=js("""
                          const row=document.querySelector('.fmr-data-table--records tbody tr'),group=row.querySelector('.fmr-admin__row-actions'),r=group.getBoundingClientRect(),buttons=[...group.querySelectorAll('button')],boxes=buttons.map(b=>b.getBoundingClientRect());
                          const total=boxes.reduce((sum,b)=>sum+b.width,0)+12*(boxes.length-1);
                          const statusCell=row.querySelector('td[data-column="status"]'),badge=statusCell.querySelector('.fmr-status-badge'),badgeText=badge.querySelector('.fmr-status-badge__text'),textRange=document.createRange();
                          textRange.selectNodeContents(badgeText);
                          const textBounds=textRange.getBoundingClientRect(),badgeBounds=badge.getBoundingClientRect(),statusBounds=statusCell.getBoundingClientRect();
                          const scroll=row.closest('.fmr-data-table__scroll'),outer=scroll.getBoundingClientRect(),cell=group.closest('td').getBoundingClientRect(),register=row.closest('.fmr-data-table'),footer=register.querySelector('.fmr-data-table__footer'),pages=footer.querySelector('.fmr-data-table__pages').getBoundingClientRect(),desktop=getComputedStyle(row).display==='table-row';
                          return {labels:buttons.map(b=>b.textContent.trim()),rows:new Set(boxes.map(b=>Math.round(b.top))).size,height:row.getBoundingClientRect().height,
                            inline:total<=r.width+1,layout:getComputedStyle(group).display,
                            statusFits:textRange.getClientRects().length===1&&textBounds.right<=badgeBounds.right-3&&textBounds.left>=badgeBounds.left&&badgeBounds.right<=statusBounds.right+1,
                            contained:scroll.scrollWidth<=scroll.clientWidth+1&&r.right<=outer.right-10&&r.left>=outer.left+10,
                            desktop, trailingInset:Math.round(cell.right-r.right), footerInset:Math.round(footer.getBoundingClientRect().right-pages.right),
                            desktopSpacing:!desktop||(cell.right-r.right>=35&&outer.right-r.right>=35&&footer.getBoundingClientRect().right-pages.right>=27),
                            deactivatedArrangement:boxes.length===3&&Math.abs(boxes[2].width-r.width)<=2&&boxes[2].top>=Math.max(boxes[0].bottom,boxes[1].bottom)+11&&(r.width>=252?Math.abs(boxes[0].top-boxes[1].top)<=1&&boxes[1].left-boxes[0].right>=11&&Math.abs(boxes[0].width-boxes[1].width)<=2:boxes[1].top>=boxes[0].bottom+11&&Math.abs(boxes[0].width-r.width)<=2&&Math.abs(boxes[1].width-r.width)<=2),
                            ordered:boxes.every((b,i)=>!i||(Math.abs(b.top-boxes[i-1].top)<1?b.left-boxes[i-1].right>=11:b.top-boxes[i-1].bottom>=11&&Math.abs(b.left-r.left)<=2)),
                            fits:buttons.every((b,i)=>{const q=boxes[i],l=b.querySelector('.fmr-button__label');return q.left>=r.left-1&&q.right<=r.right+1&&q.height>=44&&b.scrollWidth<=b.clientWidth+1&&l.scrollWidth<=l.clientWidth+1;})};
                        """)
                        expected={"pending":["Details","Approve","Reject","Delete"],"approved":["Details","Deactivate"],"deactivated":["Reactivate","Delete","Details"],"rejected":["Details","Delete"]}[key]
                        assert actions["labels"]==expected and actions["fits"] and actions["ordered"] and actions["contained"] and actions["desktopSpacing"] and actions["statusFits"],(key,w,actions)
                        if key=="deactivated" and actions["desktop"]:
                            assert actions["rows"]==2,(key,w,"desktop two-row arrangement",actions)
                        print("ADMIN_REGISTER_GUTTERS",key,w,actions["desktop"],actions["trailingInset"],actions["footerInset"],flush=True)
                        if key=="deactivated":
                            assert actions["layout"]=="grid" and actions["deactivatedArrangement"],(key,w,"Reactivate and Delete above Details",actions)
                        else:
                            assert actions["layout"]=="flex",(key,w,actions)
                            if actions["inline"]:
                                assert actions["rows"]==1,(key,w,"unnecessary wrap",actions)
                        if w==1440:
                            assert actions["rows"]<=(2 if key in ("pending","deactivated") else 1) and actions["height"]<=150,(key,w,"desktop record density",actions)
                        if w in (390,1157,1280,1366,1440):
                            capture_record_preview(js,cdp,os.environ.get("FMR_DASHBOARD_SCREENSHOT_DIR"),f"register-admin-{key}-{w}",".fmr-data-table--records")
                        if w in (390,1366,1440):
                            # Check every available action without ever submitting a mutation.
                            for action in expected:
                                click_label(".fmr-admin__row-actions button",action)
                                heading="Account details" if action=="Details" else action+" account"
                                until(lambda:js("return document.querySelector('dialog[open] h2')?.textContent===arguments[0]",heading),action+" dialog")
                                assert js("return document.querySelector('dialog[open]').textContent.includes(arguments[0])","TEST-"+key),(action,"selected identity")
                                if action!="Details":
                                    assert js("return document.querySelector('dialog[open] button[type=submit]')?.textContent.includes(arguments[0])",action.lower()),(action,"confirmation action")
                                if action in ("Approve","Delete"):
                                    assert js("return document.querySelector('dialog[open] button[type=submit]').disabled"),(action,"required confirmation")
                                click_label("dialog[open] button","Close" if action=="Details" else "Cancel")
                                until(lambda:js("return !document.querySelector('dialog[open]') && document.activeElement?.textContent.trim()===arguments[0]",action),"account action focus restored")
                    if w in (390,1440) and path=="/fleet-manager" and view in ("Vehicles","Drivers"):
                        comparison=js("""
                          const table=document.querySelector('.fmr-data-table--records table');
                          return {table:getComputedStyle(table).display==='table',rows:[...table.tBodies[0].rows].map(r=>r.getBoundingClientRect().height)};
                        """)
                        if w==1440:
                            assert comparison["table"] and max(comparison["rows"])<=160,(view,w,"desktop comparison density",comparison)
                        else:
                            assert not comparison["table"],(view,w,"mobile record reflow",comparison)
                        capture_record_preview(js,cdp,os.environ.get("FMR_DASHBOARD_SCREENSHOT_DIR"),f"register-fleet-{view.lower()}-{w}",".fmr-data-table--records")
                js("sessionStorage.clear()")
        for w,h,mobile in [(320,568,True),(390,844,True),(768,1024,False),(1440,900,False)]:
            viewport(w,h,mobile)
            page("/login",".fmr-login-form")
            js("sessionStorage.setItem('role','Driver');sessionStorage.setItem('token','layout-driver');")
            page("/driver",".fmr-driver-own-workspace")
            for view in ("Overview","My profile","My documents","Assigned vehicle","My trips","Vehicle inspection","Fuel and expenses","Incident reporting","Communications"):
                if w<1024:
                    click_label(".fmr-dashboard__menu-toggle","Menu")
                    until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"driver drawer")
                click_label(".fmr-dashboard__navigation button",view)
                until(lambda:js("return document.querySelector('.fmr-driver-own-workspace h2')?.textContent===arguments[0]",view),view)
                if view=="My documents":
                    assert js("return !!document.querySelector('input[type=file]') && document.querySelector('.fmr-driver-own-workspace').textContent.includes('Driving licence') && !document.querySelector('.fmr-driver-own-workspace').textContent.includes('carte jaune')"),"own document categories"
                assert js("return !document.querySelector('.fmr-driver-directory') && !document.querySelector('.fmr-vehicle-card')"),"driver record isolation"
                measure("/driver / "+view,w)
            js("sessionStorage.setItem('role','Driver');sessionStorage.setItem('token','layout-fleet');")
            page("/driver",".fmr-dashboard__header")
            until(lambda:js("return document.querySelector('main').textContent.includes('Driver account could not be verified')"),"server role mismatch")
            assert js("return !document.querySelector('.fmr-driver-own-workspace')"),"role mismatch blocks workspace"
            js("sessionStorage.clear()")
        for w,h,mobile in [(320,568,True),(390,844,True),(768,1024,False),(1440,900,False)]:
            viewport(w,h,mobile)
            page("/login",".fmr-login-form")
            js("sessionStorage.setItem('role','Finance Manager');sessionStorage.setItem('token','layout-finance');")
            page("/finance-manager",".fmr-finance-workspace")
            for view in ("Overview","Budget requests","Fuel budgets","Maintenance budgets","Trip budgets","Financial decisions","Reconciliation","Communications","Financial reports"):
                if w<1024:
                    click_label(".fmr-dashboard__menu-toggle","Menu")
                    until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"finance drawer")
                click_label(".fmr-dashboard__navigation button",view)
                until(lambda:js("return document.querySelector('.fmr-finance-workspace h2')?.textContent===arguments[0]",view),view)
                assert js("return !document.querySelector('.fmr-driver-directory') && !document.querySelector('input[type=file]') && !document.querySelector('.fmr-vehicle-card')"),"finance record isolation"
                if view=="Financial decisions":
                    assert js("return [...document.querySelectorAll('.fmr-finance-workspace button')].some(b=>b.disabled&&b.textContent.includes('Record decision unavailable'))"),"finance write guard"
                measure("/finance-manager / "+view,w)
            js("sessionStorage.setItem('role','Finance Manager');sessionStorage.setItem('token','layout-driver');")
            page("/finance-manager",".fmr-dashboard__header")
            until(lambda:js("return document.querySelector('main').textContent.includes('Finance account could not be verified')"),"finance role mismatch")
            assert js("return !document.querySelector('.fmr-finance-workspace')"),"role mismatch blocks finance"
            js("sessionStorage.clear()")
        viewport(1440,900,False)
        for role,token,own in [("admin","layout-admin","/admin"),("Fleet Manager","layout-fleet","/fleet-manager"),("Driver","layout-driver","/driver"),("Finance Manager","layout-finance","/finance-manager")]:
            for target in ("/admin","/fleet-manager","/driver","/finance-manager"):
                if target==own:
                    continue
                page("/login",".fmr-login-form")
                js("sessionStorage.setItem('role',arguments[0]);sessionStorage.setItem('token',arguments[1]);",role,token)
                page(target,".fmr-login-form")
                assert js("return location.pathname==='/login'"),"cross-role route denied"
                js("sessionStorage.clear()")
        for target in ("/admin","/fleet-manager","/driver","/finance-manager"):
            page(target,".fmr-login-form")
            assert js("return location.pathname==='/login'"),"anonymous route denied"
        viewport(1440,900,False)
        # Headless Chromium can expose a no-hover primary input despite receiving
        # mouse events. Verify the actual reported capability and corresponding CSS.
        cdp("Emulation.setTouchEmulationEnabled",{"enabled":False})
        typography=[]
        for role,token,target,selector in [("admin","layout-admin","/admin",".fmr-admin__section"),("Fleet Manager","layout-fleet","/fleet-manager",".fmr-operations"),("Driver","layout-driver","/driver",".fmr-driver-own-workspace"),("Finance Manager","layout-finance","/finance-manager",".fmr-finance-workspace")]:
            page("/login",".fmr-login-form")
            js("sessionStorage.setItem('role',arguments[0]);sessionStorage.setItem('token',arguments[1]);",role,token)
            page(target,selector)
            typography.append(js("const s=getComputedStyle(document.querySelector('.fmr-dashboard'));const h=getComputedStyle(document.querySelector('main h2'));return [s.fontFamily,s.fontSize,s.lineHeight,h.fontSize,h.fontWeight];"))
            supports_hover=js("return matchMedia('(hover:hover)').matches")
            # Exercise actual desktop pointer hover on a non-selected navigation control.
            target_rect=js("""
              const e=document.querySelector('.fmr-dashboard__navigation button:not([aria-current]):not(:disabled)');
              e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),s=getComputedStyle(e);
              return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height,bg:s.backgroundColor,weight:s.fontWeight};
            """)
            cdp("Input.dispatchMouseEvent",{"type":"mouseMoved","x":target_rect["x"],"y":target_rect["y"]})
            hovered=js("""
              const e=document.querySelector('.fmr-dashboard__navigation button:not([aria-current]):not(:disabled)'),r=e.getBoundingClientRect(),s=getComputedStyle(e);
              return {width:r.width,height:r.height,bg:s.backgroundColor,weight:s.fontWeight,hover:e.matches(':hover'),transform:s.transform};
            """)
            assert hovered["hover"],(role,"pointer hit test",hovered)
            if supports_hover:
                assert hovered["bg"]!=target_rect["bg"],(role,"hover feedback",hovered,target_rect)
            else:
                assert hovered["bg"]==target_rect["bg"],(role,"touch hover suppression",hovered,target_rect)
            # Active styling is independently checked using Chromium's forced
            # pseudo-state, including on no-hover devices.
            cdp("DOM.enable",{})
            cdp("CSS.enable",{})
            root=cdp("DOM.getDocument",{})["root"]["nodeId"]
            node=cdp("DOM.querySelector",{"nodeId":root,"selector":".fmr-dashboard__navigation button:not([aria-current]):not(:disabled)"})["nodeId"]
            assert node
            cdp("CSS.forcePseudoState",{"nodeId":node,"forcedPseudoClasses":["active"]})
            assert js("return getComputedStyle(document.querySelector('.fmr-dashboard__navigation button:not([aria-current]):not(:disabled)')).backgroundColor")!=target_rect["bg"],(role,"active feedback")
            cdp("CSS.forcePseudoState",{"nodeId":node,"forcedPseudoClasses":[]})
            print("NAVIGATION_INTERACTION",role,"hover" if supports_hover else "no-hover",flush=True)
            assert hovered["width"]==target_rect["width"] and hovered["height"]==target_rect["height"] and hovered["weight"]==target_rect["weight"] and hovered["transform"]=="none",(role,"hover geometry",hovered)
            cdp("Input.dispatchMouseEvent",{"type":"mouseMoved","x":1400,"y":5})
            js("sessionStorage.clear()")
        assert all(t==typography[0] for t in typography),("inconsistent workspace typography",typography)
        assert typography[0][1:]==["16px","25.6px","24px","600"],("workspace typography scale",typography[0])

        # Shared shell regression: every role across both sides of the breakpoint,
        # phone landscape and common laptop widths. Keep earlier section tests.
        dashboard_roles=[("admin","layout-admin","/admin",".fmr-admin__section"),
            ("Fleet Manager","layout-fleet","/fleet-manager",".fmr-operations"),
            ("Driver","layout-driver","/driver",".fmr-driver-own-workspace"),
            ("Finance Manager","layout-finance","/finance-manager",".fmr-finance-workspace")]
        for role,token,path,selector in dashboard_roles:
            viewport(1440,900,False)
            page("/login",".fmr-login-form")
            js("sessionStorage.setItem('role',arguments[0]);sessionStorage.setItem('token',arguments[1]);",role,token)
            page(path,selector)
            until(lambda:js("return document.querySelector('.fmr-dashboard__profile-name')?.textContent.includes('Sample Employee')"),"synthetic profile ready")
            for w,h,mobile in [(320,568,True),(390,844,True),(430,932,True),(844,390,True),(768,1024,False),(1023,768,False),(1024,768,False),(1280,800,False),(1440,900,False),(1920,1080,False),(2560,1440,False)]:
                viewport(w,h,mobile)
                compact=w<1024
                until(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle')===arguments[0] && !!document.querySelector('.fmr-dashboard__sidebar-toggle')!==arguments[0]",compact),"shared navigation breakpoint")
                js("window.scrollTo(0,0)")
                measure(path+" / shared shell",w)
                assert js("return document.querySelectorAll(\'.fmr-dashboard__brand svg[data-brand=\\\"fleet-master\\\"]\').length===1"),(path,w,"shared original brand mark")
                shell=js("""
                  const main=document.querySelector('#dashboard-main'),header=document.querySelector('.fmr-dashboard__header');
                  const footer=document.querySelector('footer[aria-label="Product ownership"]');
                  const controls=[...header.querySelectorAll('button')];
                  return {inside:[header,main,...controls].every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=document.documentElement.clientWidth+1}),
                    touch:controls.every(e=>e.getBoundingClientRect().height>=44),
                    bottom:footer.getBoundingClientRect().bottom,viewport:window.innerHeight};
                """)
                assert shell["inside"] and shell["touch"] and shell["bottom"]>=shell["viewport"]-1,(path,w,shell)
                density=js("""
                  const breadcrumb=document.querySelector('.fmr-dashboard__breadcrumb');
                  const alerts=[...document.querySelectorAll('#dashboard-main > .fmr-alert-region:empty')];
                  return {breadcrumbVisible:getComputedStyle(breadcrumb).display!=='none',
                    emptyAlerts:alerts.every(e=>getComputedStyle(e).position==='absolute'&&e.getBoundingClientRect().height<=1&&e.hasAttribute('aria-atomic')&&['alert','status'].includes(e.getAttribute('role'))),
                    emptyAlertCount:alerts.length};
                """)
                assert density["breadcrumbVisible"]!=compact and density["emptyAlerts"],(path,w,"compact density",density)
                if role=="admin":
                    assert density["emptyAlertCount"]>=3,(path,w,"persistent accessible feedback regions",density)
                directory=os.environ.get("FMR_DASHBOARD_SCREENSHOT_DIR")
                if directory and w in (390,844,1440,1920,2560):
                    target=pathlib.Path(directory)
                    target.mkdir(parents=True,exist_ok=True)
                    until(lambda:js("return document.fonts.status==='loaded'"),"dashboard fonts")
                    (target / f"{path[1:]}-{w}x{h}.png").write_bytes(base64.b64decode(cdp("Page.captureScreenshot",{"format":"png"})["data"],validate=True))
                if compact:
                    click_label(".fmr-dashboard__menu-toggle","Menu")
                    until(lambda:js("return !!document.querySelector('.fmr-workspace-drawer[open]')"),"shared drawer open")
                    check=js("""
                      const d=document.querySelector('.fmr-workspace-drawer'),r=d.getBoundingClientRect();
                      const buttons=[...d.querySelectorAll('.fmr-dashboard__navigation button')],first=buttons[0].getBoundingClientRect();
                      return {inside:r.left>=-1&&r.right<=document.documentElement.clientWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1,
                       oneColumn:buttons.every(b=>Math.abs(b.getBoundingClientRect().left-first.left)<=2),
                       touch:buttons.every(b=>b.getBoundingClientRect().height>=44),horizontal:d.scrollWidth<=d.clientWidth+1};
                    """)
                    assert all(check.values()),(path,w,"drawer geometry",check)
                    if directory and w==390:
                        (target / f"{path[1:]}-menu-{w}x{h}.png").write_bytes(base64.b64decode(cdp("Page.captureScreenshot",{"format":"png"})["data"],validate=True))
                    cdp("Input.dispatchKeyEvent",{"type":"keyDown","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    cdp("Input.dispatchKeyEvent",{"type":"keyUp","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
                    until(lambda:js("return !document.querySelector('.fmr-workspace-drawer') && document.activeElement?.classList.contains('fmr-dashboard__menu-toggle')"),"shared drawer focus restored")
                else:
                    click_label(".fmr-dashboard__sidebar-toggle","Collapse")
                    until(lambda:js("return document.querySelector('.fmr-dashboard').dataset.sidebarCollapsed==='true'"),"shared collapsed sidebar")
                    measure(path+" / shared collapsed sidebar",w)
                    click_label(".fmr-dashboard__sidebar-toggle","Expand")
                    until(lambda:js("return document.querySelector('.fmr-dashboard').dataset.sidebarCollapsed==='false'"),"shared expanded sidebar")
            for boundary in (1157,1158,1280,1366):
                viewport(boundary,800,False)
                measure(path+" / action boundary",boundary)
                assert_action_breakpoint(js,path,boundary)
            if role=="admin":
                viewport(1157,340,False)
                assert_admin_scroll(js,cdp,"legacy admin short laptop",True)
                viewport(1920,540,False)
                assert_admin_scroll(js,cdp,"legacy admin wide desktop",False)
                viewport(390,568,True)
                until(lambda:js("return !!document.querySelector('.fmr-dashboard__menu-toggle')"),"legacy compact scroll layout")
                assert_admin_mobile_scroll(js,cdp,"legacy admin phone")
            js("sessionStorage.clear()")
        print("RESPONSIVE_BROWSER_CHECKS_PASSED",flush=True)
    finally:
        if session:
            try:
                request("DELETE","/session/"+session)
            except Exception:
                pass
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
        server.shutdown()
        server.server_close()

if __name__=="__main__":
    run()
