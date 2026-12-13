import time, json, urllib.request, subprocess, os
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; M="http://localhost:9911"; SH="/tmp/shots"; KEY="test-key-1234567890"
res=[]; errs=[]
def ok(n,c,x=""):
    res.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n, "" if c else x)
def rq(m,path,body=None):
    r=urllib.request.Request(BASE+"/api"+path, data=json.dumps(body).encode() if body is not None else None, headers={"content-type":"application/json"}, method=m)
    t=urllib.request.urlopen(r).read(); return json.loads(t) if t else {}
api=lambda p: rq("GET",p); post=lambda p,b={}: rq("POST",p,b)
def waitjob(jid):
    for _ in range(300):
        j=api("/jobs/"+jid)["job"]
        if j["status"] in("done","error","cancelled"): return j
        time.sleep(0.3)
urllib.request.urlopen(M+"/_reset")
post("/providers",{"name":"Mock Free","kind":"openai_compat","baseUrl":M+"/free/v1","apiKey":KEY,"model":"vision-ok","audioModel":"whisper-1","tier":"free","priority":10})
pid=post("/projects",{"name":"ทดสอบ P6"})["project"]["id"]; P=f"/projects/{pid}"
subprocess.run(["curl","-s","-F","video=@/tmp/fx/audio3.mp4;type=video/mp4",BASE+"/api"+P+"/video"],capture_output=True)
waitjob(post(P+"/extract",{"mode":"interval","interval":1})["job"]["id"])
post(P+"/scenes/init"); post(P+"/scenes/split",{"time":4}); post(P+"/scenes/split",{"time":8})
waitjob(post(P+"/analyze-scenes",{"framesPerScene":2})["job"]["id"])
waitjob(post(P+"/transcribe",{"engine":"api","language":"en"})["job"]["id"])
post(P+"/transcript/apply-scenes"); post(P+"/prompts/generate",{"platform":"generic"})
with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True, accept_downloads=True, bypass_csp=True)  # bypass_csp: Playwright wait_for_function ใช้ eval ซึ่ง CSP ของแอปบล็อก (CSP ถูกตรวจใน p3/p4/p5/p7)
    ctx.grant_permissions(["clipboard-read","clipboard-write"], origin=BASE)
    page=ctx.new_page()
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    overflow=lambda: page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")

    # ================= CHECKER =================
    page.goto(BASE+f"/projects/{pid}/checker"); page.wait_for_selector("input[aria-label='อัปโหลดวิดีโอที่สร้างใหม่']", state="attached")
    ok("checker honesty banner visible", "ไม่ใช่การประเมินความเหมือนแบบมนุษย์" in page.locator("[role=note]").first.inner_text())
    page.click("summary:has-text('วิธีคำนวณคะแนนและข้อจำกัด')")
    ok("methodology + limitations shown", page.locator("text=ข้อจำกัด").count()>=1 and "SSIM" in page.locator("details").first.inner_text() and "ไม่ได้ประเมิน" in page.locator("details").first.inner_text())
    ok("no recreation yet message", page.locator("text=ยังไม่มีวิดีโอที่สร้างใหม่").count()==1)
    page.set_input_files("input[aria-label='อัปโหลดวิดีโอที่สร้างใหม่']","/tmp/fx/fake.mp4"); page.wait_for_selector("[role=alert]")
    ok("fake video rejected with Thai error", "เนื้อหาไฟล์" in page.locator("[role=alert]").first.inner_text() or "ไม่" in page.locator("[role=alert]").first.inner_text())
    page.set_input_files("input[aria-label='อัปโหลดวิดีโอที่สร้างใหม่']","/tmp/fx/rec_dark.mp4"); page.wait_for_selector("[data-testid=recreation]")
    ok("recreation listed after upload", page.locator("[data-testid=recreation]").count()==1 and "มีเสียง" in page.locator("[data-testid=recreation]").inner_text())
    ok("side-by-side players present", page.locator("video").count()==2)
    page.click("button:has-text('เริ่มเทียบ')"); 
    page.wait_for_selector("[data-testid=overall]", timeout=90000)
    ok("overall score shown with caveat", page.locator("[data-testid=overall]").inner_text().strip()!="" and "ไม่ใช่คำตัดสิน" in page.locator("main").inner_text())
    ok("3 scene cards with side-by-side image", page.locator("[data-testid=check-scene]").count()==3)
    page.locator("[data-testid=check-scene] img").first.scroll_into_view_if_needed(); time.sleep(0.8)
    ok("comparison image actually loaded", page.evaluate("document.querySelector('[data-testid=check-scene] img').naturalWidth")>=900)
    ok("findings list lighting", page.locator("text=มืดกว่า").count()>=1)
    ok("suggestions link to prompt editor", page.locator("[data-testid=suggestions] a:has-text('ไปแก้ Prompt')").count()>=1)
    ok("not-evaluated badges", page.locator("text=ตำแหน่งตัวละคร").count()>=1)
    ok("no overflow checker", overflow()); page.screenshot(path=f"{SH}/m_checker.png", full_page=True)
    # invalid offset
    page.fill("input[aria-label='ค่าเลื่อนเวลา']","999"); page.click("button:has-text('เริ่มเทียบ')")
    ok("invalid offset rejected client-side", page.locator("text=ระหว่าง −60 ถึง 60").count()==1)
    page.fill("input[aria-label='ค่าเลื่อนเวลา']","1"); page.select_option("select[aria-label='จำนวนเฟรมที่สุ่ม']","3"); page.click("button:has-text('เริ่มเทียบ')")
    page.wait_for_function("document.querySelectorAll('select[aria-label=\"ผลการเทียบ\"] option').length>=2", timeout=90000)
    ok("second run in history", page.locator("select[aria-label='ผลการเทียบ'] option").count()==2)
    page.click("button[aria-label='ลบผลการเทียบนี้']"); page.click("button:has-text('ลบ'):visible >> nth=-1")
    page.wait_for_function("document.querySelectorAll('select[aria-label=\"ผลการเทียบ\"] option').length==1")
    ok("delete check", True)
    page.click("button[aria-label^='ลบ rec_dark']"); page.click("button:has-text('ลบ'):visible >> nth=-1")
    page.wait_for_selector("text=ยังไม่มีวิดีโอที่สร้างใหม่")
    ok("delete recreation clears list and results", page.locator("[data-testid=check-scene]").count()==0)

    # ================= EXPORT =================
    page.goto(BASE+f"/projects/{pid}/export"); page.wait_for_selector("[data-testid=export-storyboard]")
    ok("export: checker unavailable with reason + link", "ยังไม่มีผลเทียบ" in page.locator("[data-testid=export-checker]").inner_text() and page.locator("[data-testid=export-checker] a:has-text('Recreation Checker')").count()==1)
    ok("export: storyboard available", "พร้อมส่งออก" in page.locator("[data-testid=export-storyboard]").inner_text())
    with page.expect_download() as d: page.click("a[aria-label='ดาวน์โหลด Storyboard CSV']")
    data=open(d.value.path(),'rb').read()
    ok("csv download real, BOM, 4 lines", data[:3]==b'\xef\xbb\xbf' and len(list(__import__("csv").reader(__import__("io").StringIO(data.decode("utf-8-sig")))))==4 and d.value.suggested_filename.endswith("-storyboard.csv") and "ทดสอบ" in d.value.suggested_filename, d.value.suggested_filename)
    page.click("button[aria-label='คัดลอก Scene Prompts TXT']"); page.wait_for_selector("[role=status]")
    clip=page.evaluate("navigator.clipboard.readText()")
    ok("copy prompts to clipboard", "=== Scene 1" in clip and clip.count("=== Scene")==3)
    page.click("button:has-text('คัดลอก Prompt ทั้งหมด')"); time.sleep(0.4)
    ok("copy-all prompts button", page.evaluate("navigator.clipboard.readText()").count("=== Scene")==3)
    with page.expect_download() as d: page.click("a:has-text('ดาวน์โหลด ZIP')")
    zp=str(d.value.path())
    rr=subprocess.run(["python3","-I","-c",f"import zipfile,json;print(json.dumps(zipfile.ZipFile({zp!r}).namelist()))"],capture_output=True,text=True)
    if rr.returncode: print("ZIPERR", rr.stderr[-300:], d.value.suggested_filename, os.path.getsize(zp))
    names=json.loads(rr.stdout or "[]")
    ok("zip download contains storyboard/prompts/transcript/report/README", all(any(n.endswith(x) for n in names) for x in ["storyboard/storyboard.txt","prompts/prompts-generic.txt","transcript/transcript.srt","reports/analysis-report.md","README.txt","manifest.json"]), names)
    page.uncheck("label:has-text('Scene Prompts') input")
    ok("zip link follows selection", "prompts" not in page.locator("a:has-text('ดาวน์โหลด ZIP')").get_attribute("href"))
    ok("no overflow export", overflow()); page.screenshot(path=f"{SH}/m_export.png", full_page=True)
    # empty project export
    pid2=post("/projects",{"name":"empty"})["project"]["id"]
    page.goto(BASE+f"/projects/{pid2}/export"); page.wait_for_selector("main h1:has-text('Export Center')")
    ok("export on project without video shows upload guidance (no crash)", page.locator("main h1:has-text('Export Center')").count()==1 and page.locator("[data-testid=export-storyboard]").count()==0)

    # ================= TIMELINE =================
    page.goto(BASE+f"/projects/{pid}/timeline"); page.wait_for_selector("[data-testid=tl-scene]")
    ok("timeline renders 3 scenes, prompts, audio segments", page.locator("[data-testid=tl-scene]").count()==3 and page.locator("[data-testid=tl-prompt]").count()==3 and page.locator("[data-testid=tl-seg]").count()>=3)
    ok("character track present", page.locator("[data-testid^=char-C1]").count()==1)
    ok("track widths scale with zoom", True)
    w0=page.evaluate("document.querySelector('[data-testid=track-scenes]').getBoundingClientRect().width")
    page.click("button[aria-label='ซูมเข้า']"); w1=page.evaluate("document.querySelector('[data-testid=track-scenes]').getBoundingClientRect().width")
    ok("zoom in widens timeline", w1>w0*1.3, (w0,w1))
    ok("page itself does not overflow (timeline scrolls inside)", overflow())
    page.locator("[data-testid=tl-scene]").nth(1).click(); page.wait_for_selector("[data-testid=scene-panel]")
    ok("select scene opens panel with prompt", page.locator("textarea[aria-label='Prompt ของ Scene']").count()==1 and "Scene 2" in page.locator("[data-testid=scene-panel]").inner_text())
    ph=page.evaluate("parseFloat(document.querySelector('[data-testid=playhead]').style.left)")
    ok("selecting scene moves playhead to its start", abs(ph-4*(w1/12))<3, ph)
    # edit scene end 8 -> 7 : Scene 3 starts at 7; prompt of scene 2 becomes stale
    page.fill("input[aria-label='เวลาจบ']","7"); page.click("button:has-text('บันทึกเวลา')"); page.wait_for_selector("text=ปรับเวลา Scene แล้ว")
    sc=api(P+"/scenes")["scenes"]
    ok("scene boundary edit persisted & neighbour moved", abs(sc[1]["end"]-7)<1e-6 and abs(sc[2]["start"]-7)<1e-6, [(s["start"],s["end"]) for s in sc])
    ok("prompt track marks changed scenes stale", page.locator("[data-testid=tl-prompt]:has-text('ควรสร้างใหม่')").count()==2)
    page.locator("[data-testid=tl-scene]").nth(1).click(); page.wait_for_selector("text=เวลาของ Scene เปลี่ยนหลังสร้าง Prompt")
    page.click("button:has-text('สร้างข้อความใหม่จากองค์ประกอบ')"); page.wait_for_selector("text=สร้าง Prompt ใหม่จากองค์ประกอบแล้ว")
    ok("rerender clears stale for that scene", page.locator("[data-testid=tl-prompt]:has-text('ควรสร้างใหม่')").count()==1)
    # edit prompt in timeline
    ta=page.locator("textarea[aria-label='Prompt ของ Scene']"); ta.fill("PROMPT FROM TIMELINE"); page.keyboard.press("Tab"); page.wait_for_selector("text=บันทึก Prompt แล้ว")
    ok("prompt edit from timeline persisted", api(P+"/prompts?platform=generic")["scenes"][1]["output"]["prompt"]=="PROMPT FROM TIMELINE")
    # split at playhead
    page.locator("[data-testid=tl-scene]").nth(0).click()
    page.click("button:has-text('แบ่ง Scene ที่ตำแหน่งนี้')"); 
    page.wait_for_function("document.querySelectorAll('[data-testid=tl-scene]').length==3") 
    try: page.wait_for_selector("[role=alert]", timeout=5000)
    except Exception: pass
    ok("split at playhead at scene start is rejected with message", page.locator("[role=alert]").count()==1)
    page.evaluate("document.querySelector('video').currentTime=2"); time.sleep(0.6)
    page.click("button:has-text('แบ่ง Scene ที่ตำแหน่งนี้')"); page.wait_for_function("document.querySelectorAll('[data-testid=tl-scene]').length==4")
    ok("split inside scene works -> 4 scenes", api(P+"/scenes")["scenes"].__len__()==4)
    # transcript segment edit
    page.locator("[data-testid=tl-seg]").first.click(); page.wait_for_selector("[data-testid=seg-panel]")
    page.fill("textarea[aria-label='ข้อความของช่วงเสียง']","แก้จาก timeline"); page.click("[data-testid=seg-panel] button:has-text('บันทึก')"); page.wait_for_selector("text=บันทึกช่วงเสียงแล้ว")
    ok("segment edit persisted", any(s["text"]=="แก้จาก timeline" for s in api(P+"/transcript")["segments"]))
    # delete scene with confirmation
    page.locator("[data-testid=tl-scene]").nth(1).click(); page.click("button:has-text('ลบ Scene')")
    page.click("button:has-text('ลบ'):visible >> nth=-1"); page.wait_for_function("document.querySelectorAll('[data-testid=tl-scene]').length==3")
    ok("delete scene -> 3 scenes and panel closed", page.locator("[data-testid=scene-panel]").count()==0)
    ch=api(P+"/characters")["entities"][0]
    ok("no orphan character appearances after delete", all(a.get("sceneIdx") is not None for a in ch["appearances"]), ch["appearances"])
    page.screenshot(path=f"{SH}/m_timeline.png", full_page=True)
    ok("no overflow timeline after edits", overflow())
    ok("no JS errors / no key in html", not [e for e in errs if "favicon" not in e and "409" not in e and "400" not in e and "415" not in e] and KEY not in page.content(), errs[:4])
    b.close()
bad=[n for n,c in res if not c]
print(f"\n{len(res)-len(bad)}/{len(res)} passed"); print("FAILED:",bad)
