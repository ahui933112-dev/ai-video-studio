import time, json, urllib.request, urllib.parse
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; M="http://localhost:9911"; SH="/tmp/shots"; KEY="test-key-1234567890"
res=[]; errs=[]
def ok(n,c,x=""):
    res.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n, "" if c else x)
def rq(m,path,body=None):
    r=urllib.request.Request(BASE+"/api"+path, data=json.dumps(body).encode() if body is not None else None, headers={"content-type":"application/json"}, method=m)
    t=urllib.request.urlopen(r).read(); return json.loads(t) if t else {}
api=lambda p: rq("GET",p); post=lambda p,b={}: rq("POST",p,b)
def stats(): return json.load(urllib.request.urlopen(M+"/_stats"))
def waitjob(jid):
    for _ in range(200):
        j=api("/jobs/"+jid)["job"]
        if j["status"] in("done","error","cancelled"): return j
        time.sleep(0.3)
urllib.request.urlopen(M+"/_reset")
free=post("/providers",{"name":"Mock Free","kind":"openai_compat","baseUrl":M+"/free/v1","apiKey":KEY,"model":"vision-ok","audioModel":"whisper-1","tier":"free","priority":10})["provider"]
# project via API
pid=post("/projects",{"name":"P5 ui"})["project"]["id"]; P=f"/projects/{pid}"
import subprocess
subprocess.run(["curl","-s","-F","video=@/tmp/fx/audio3.mp4;type=video/mp4",BASE+"/api"+P+"/video"],capture_output=True)
waitjob(post(P+"/extract",{"mode":"interval","interval":1})["job"]["id"])
post(P+"/scenes/init"); post(P+"/scenes/split",{"time":4}); post(P+"/scenes/split",{"time":8})
waitjob(post(P+"/analyze-scenes",{"framesPerScene":2})["job"]["id"])
waitjob(post(P+"/transcribe",{"engine":"api","language":"en"})["job"]["id"])
post(P+"/transcript/apply-scenes")
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_context(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True).new_page()
    b.contexts[0].grant_permissions(["clipboard-read","clipboard-write"], origin=BASE)
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    overflow=lambda: page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    # storyboard link
    page.goto(BASE+f"/projects/{pid}/storyboard"); page.wait_for_selector("[data-testid=board-scene]")
    page.click("a:has-text('สร้าง Prompt จาก Storyboard')"); page.wait_for_selector("button:has-text('สร้าง Prompt ทุก Scene')")
    ok("storyboard links to prompt generator", "/prompts" in page.url)
    ok("honesty banner (no platform connection)", "ไม่ได้เชื่อมต่อ" in page.locator("[role=note]").first.inner_text())
    ok("empty state before generation", page.locator("[data-testid=prompt-scene]").count()==3 and page.locator("text=ยังไม่ได้สร้าง Prompt ของ Scene นี้").count()==3)
    before=stats()
    page.click("button:has-text('สร้าง Prompt ทุก Scene')"); page.wait_for_selector("textarea[aria-label='Prompt Scene 1']")
    ok("3 prompt cards generated", page.locator("textarea[aria-label^='Prompt Scene']").count()==3)
    ok("generation made no AI call", stats()==before)
    t1=page.locator("textarea[aria-label='Prompt Scene 1']").input_value()
    ok("prompt mentions C1", "C1" in t1, t1[:120])
    ok("completeness shown", "องค์ประกอบ" in page.locator("[data-testid=prompt-scene]").first.inner_text())
    ok("no overflow generator", overflow()); page.screenshot(path=f"{SH}/m_prompts.png", full_page=True)
    # platform switch
    page.select_option("select[aria-label='แพลตฟอร์ม']","veo"); page.wait_for_selector("li:has-text('ความยาวคลิปโดยประมาณ')")
    ok("veo: no prompts yet until generate", page.locator("text=ยังไม่ได้สร้าง Prompt ของ Scene นี้").count()==3)
    page.click("button:has-text('สร้าง Prompt ทุก Scene')"); page.wait_for_selector("textarea[aria-label='Prompt Scene 1']")
    ok("veo prompt generated", api(P+"/prompts?platform=veo")["scenes"][0]["output"] is not None)
    ok("adapter notes tell user to verify", "ตรวจ" in page.locator("main").inner_text())
    # edit prompt
    ta=page.locator("textarea[aria-label='Prompt Scene 1']"); ta.fill(ta.input_value()+" EDITED-TAIL"); page.keyboard.press("Tab"); time.sleep(0.8)
    o=api(P+"/prompts?platform=veo")["scenes"][0]["output"]
    ok("prompt edit persisted + marked edited", "EDITED-TAIL" in o["prompt"] and o["edited"])
    ok("edited badge shows", page.locator("text=แก้ไขเอง").count()>=1)
    # edit element
    page.locator("[data-testid=prompt-scene]").first.locator("summary:has-text('องค์ประกอบ 21')").click()
    el=page.locator("textarea[aria-label='lighting Scene 1']"); el.fill("warm golden light from the left"); page.keyboard.press("Tab"); time.sleep(0.8)
    e=api(P+"/prompts?platform=veo")["scenes"][0]["elements"]["lighting"]
    ok("element edit persisted basis=user", e["text"]=="warm golden light from the left" and e["basis"]=="user")
    page.reload(); page.wait_for_selector("textarea[aria-label='Prompt Scene 1']")
    ok("persists after reload", page.locator("textarea[aria-label='Prompt Scene 1']").input_value().endswith("EDITED-TAIL") or "warm golden" in page.locator("textarea[aria-label='Prompt Scene 1']").input_value())
    ok("unspecified elements labelled", page.locator("text=ไม่ระบุ").count()>0)
    # rerender
    page.locator("button:has-text('สร้างข้อความใหม่จากองค์ประกอบ')").first.click(); time.sleep(1)
    page.wait_for_selector("textarea[aria-label='Prompt Scene 1']")
    cur=page.locator("textarea[aria-label='Prompt Scene 1']").input_value()
    ok("rerender uses edited element, drops hand tail", "warm golden light" in cur and "EDITED-TAIL" not in cur, cur[:200])
    # copy / download
    page.locator("button:has-text('คัดลอก Prompt')").first.click(); time.sleep(0.4)
    clip=page.evaluate("navigator.clipboard.readText()")
    ok("copy puts prompt on clipboard", clip.strip()==cur.strip(), clip[:60])
    with page.expect_download() as d: page.click("button:has-text('ดาวน์โหลดทั้งหมด')")
    txt=open(d.value.path()).read()
    ok("download all has 3 scenes", txt.count("=== Scene")==3)
    # improver: no provider eligible → only free exists
    page.locator("a:has-text('ปรับปรุงด้วย Improver')").first.click(); page.wait_for_selector("select[aria-label='โหมด']")
    ok("improver preselects scene via query", "scene=" in page.url and page.locator("[data-testid=current-prompt]").count()==1)
    ok("improver warning about meaning", "ไม่รับประกัน" in page.locator("[role=note]").first.inner_text())
    ok("no overflow improver", overflow())
    n0=stats().get("improve",0)
    page.check("label:has-text('กล้อง') input"); page.check("label:has-text('หาข้อมูลที่ขาด') input")
    page.click("button:has-text('ปรับปรุง Prompt')"); page.wait_for_selector("[data-testid=improvement]", timeout=30000)
    ok("exactly 1 API call for improve", stats().get("improve",0)==n0+1)
    ok("diff: improved contains addition highlight", page.locator("[data-testid=improved] span.bg-emerald-500\\/25").count()>=1)
    ok("missing details listed (not invented)", "shadows" in page.locator("[data-testid=improvement]").inner_text())
    ok("no warnings when preserved", page.locator("[data-testid=improvement] [role=alert]").count()==0)
    page.screenshot(path=f"{SH}/m_improver.png", full_page=True)
    sid=api(P+"/prompts?platform=veo")["scenes"][0]["sceneId"]
    orig=api(P+"/prompts?platform=veo")["scenes"][0]["output"]["prompt"]
    page.click("button:has-text('ปฏิเสธ')"); page.wait_for_selector("text=ปฏิเสธข้อเสนอแล้ว")
    ok("reject keeps original", api(P+"/prompts?platform=veo")["scenes"][0]["output"]["prompt"]==orig)
    page.click("button:has-text('ปรับปรุง Prompt')"); page.wait_for_selector("[data-testid=improvement]")
    ok("same request again -> cache, no extra API call", stats().get("improve",0)==n0+1 and page.locator("text=แคช").count()>=1, stats())
    page.click("button:has-text('ใช้ข้อความนี้')"); page.wait_for_selector("text=ใช้ข้อความที่ปรับปรุงแล้ว")
    cur=api(P+"/prompts?platform=veo")["scenes"][0]["output"]
    ok("accept applies improved text", cur["source"]=="improved" and "camera holds steady" in cur["prompt"])
    # review mode
    page.select_option("select[aria-label='โหมด']","review"); page.click("button:has-text('ตรวจ Prompt')"); page.wait_for_selector("[data-testid=improvement]")
    ok("review shows issues, no accept button", page.locator("text=จุดที่ควรแก้").count()==1 and page.locator("button:has-text('ใช้ข้อความนี้')").count()==0)
    page.click("button:has-text('ปิดผลการตรวจ')"); time.sleep(0.5)
    # preservation warning with drop-ref model
    api_p=rq("PATCH","/providers/"+free["id"],{"model":"drop-ref"})
    page.select_option("select[aria-label='โหมด']","rewrite"); page.uncheck("label:has-text('กล้อง') input"); page.check("label:has-text('ตัวละคร') input")
    page.click("button:has-text('ปรับปรุง Prompt')"); page.wait_for_selector("[data-testid=improvement]")
    w=page.locator("[data-testid=improvement] [role=alert]")
    ok("preservation warnings shown", w.count()==1 and "C1" in w.inner_text(), w.inner_text() if w.count() else "none")
    page.screenshot(path=f"{SH}/m_improver_warn.png", full_page=True)
    page.click("button:has-text('ปฏิเสธ')"); time.sleep(0.5)
    # paid approval flow
    rq("PATCH","/providers/"+free["id"],{"enabled":False})
    paid=post("/providers",{"name":"Mock Paid","kind":"openai_compat","baseUrl":M+"/paid/v1","apiKey":KEY,"model":"vision-ok","tier":"paid","priority":1})["provider"]
    page.reload(); page.wait_for_selector("button:has-text('ปรับปรุง Prompt')")
    pc0=stats().get("paid",{}) if isinstance(stats().get("paid"),dict) else stats().get("paid",0)
    page.click("button:has-text('ปรับปรุง Prompt')"); page.wait_for_selector("[role=alertdialog]")
    ok("paid provider needs approval dialog", "อาจมีค่าใช้จ่าย" in page.locator("[role=alertdialog]").inner_text())
    pc1=stats().get("paid",{}) if isinstance(stats().get("paid"),dict) else stats().get("paid",0)
    ok("no paid call before approval", pc0==pc1)
    page.click("button:has-text('ไม่อนุมัติ')"); ok("decline closes dialog", page.locator("[role=alertdialog]").count()==0)
    page.click("button:has-text('ปรับปรุง Prompt')"); page.wait_for_selector("[role=alertdialog]"); page.click("button:has-text('อนุมัติสำหรับครั้งนี้')")
    page.wait_for_selector("[data-testid=improvement]", timeout=30000)
    ok("approved -> result from paid provider", "Mock Paid" in page.locator("[data-testid=improvement]").inner_text())
    # no provider at all
    page.click("button:has-text('ปฏิเสธ')"); time.sleep(0.5)
    rq("DELETE","/providers/"+paid["id"]); rq("DELETE","/providers/"+free["id"])
    page.reload(); page.wait_for_selector("select[aria-label='โหมด']")
    ok("no provider -> guidance to settings", page.locator("a:has-text('ไปตั้งค่า API Settings')").count()==1 and page.locator("button:has-text('ปรับปรุง Prompt')").count()==0 or page.locator("button:has-text('ปรับปรุง Prompt')").is_disabled())
    # nav no longer placeholder
    page.goto(BASE+f"/projects/{pid}/prompts"); page.wait_for_selector("textarea[aria-label='Prompt Scene 1']")
    ok("page error free", not [e for e in errs if "favicon" not in e and "409" not in e], errs[:3])
    ok("api key never in html", KEY not in page.content())
    b.close()
bad=[n for n,c in res if not c]
print(f"\n{len(res)-len(bad)}/{len(res)} passed"); print("FAILED:",bad)
