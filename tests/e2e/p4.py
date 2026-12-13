import time, json, urllib.request
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; FX="/tmp/fx"; SH="/tmp/shots"
res=[]; errs=[]
def ok(n,c,x=""):
    res.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n, x)
def api(path): return json.load(urllib.request.urlopen(BASE+"/api"+path))
def post(path, body):
    r=urllib.request.Request(BASE+"/api"+path, data=json.dumps(body).encode(), headers={"content-type":"application/json"}, method="POST")
    return json.load(urllib.request.urlopen(r))
with sync_playwright() as p:
    b=p.chromium.launch()
    page=b.new_context(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True).new_page()
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("response", lambda r: print("   HTTP", r.status, r.url.replace(BASE,"")) if r.status>=400 else None)
    overflow=lambda: page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    # provider with audio model through UI
    page.goto(BASE+"/settings")
    page.click("main >> button:has-text('เพิ่ม Provider')"); page.wait_for_selector("[role=dialog]")
    page.select_option("[role=dialog] select >> nth=0","custom")
    page.fill("[role=dialog] label:has-text('ชื่อที่แสดง') input","Mock ASR")
    page.fill("[role=dialog] label:has-text('Base URL') input","http://localhost:9911/free/v1")
    page.fill("[role=dialog] input[type=password]","test-key-1234567890")
    page.fill("[role=dialog] input[list=models]","vision-ok")
    page.select_option("[role=dialog] label:has-text('ประเภทค่าใช้จ่าย') select","free")
    page.fill("[role=dialog] label:has-text('โมเดลถอดเสียง') input","whisper-1")
    page.click("[role=dialog] button:has-text('บันทึก')"); page.wait_for_selector("[role=dialog]", state="detached")
    page.wait_for_selector("text=ถอดเสียง: whisper-1")
    ok("provider with audio model saved via UI", api("/providers")["providers"][0]["audioModel"]=="whisper-1")
    # project w/ audio
    page.goto(BASE+"/new"); page.fill("input[placeholder^='เช่น']","P4 test"); page.click("button:has-text('สร้างและไปอัปโหลดวิดีโอ')")
    page.wait_for_selector("text=ลากวิดีโอมาวาง"); page.set_input_files("input[type=file]", f"{FX}/audio3.mp4"); page.wait_for_selector("h2:has-text('ข้อมูลวิดีโอ')", timeout=30000)
    pid=api("/projects")["projects"][0]["id"]
    post(f"/projects/{pid}/extract", {"mode":"interval","interval":1,"maxFrames":100}); 
    for _ in range(40):
        if api(f"/projects/{pid}/frames?limit=1")["total"]>=12: break
        time.sleep(0.5)
    post(f"/projects/{pid}/scenes/init", {}); post(f"/projects/{pid}/scenes/split", {"time":4}); post(f"/projects/{pid}/scenes/split", {"time":8})
    # audio page
    page.goto(BASE+f"/projects/{pid}/audio"); page.wait_for_selector("text=ถอดเสียง >> nth=0")
    page.wait_for_selector("text=เรียก API")
    ok("preview shows API request count and provider", "1" in page.locator("[aria-live=polite]").inner_text() and "Mock ASR" in page.locator("[aria-live=polite]").inner_text(), page.locator("[aria-live=polite]").inner_text()[:100])
    ok("empty transcript state", page.locator("text=ยังไม่มี Transcript").count()==1)
    page.fill("input[aria-label='รหัสภาษา']","en"); time.sleep(0.5)
    page.click("button:has-text('เริ่มถอดเสียง')")
    page.wait_for_selector("[data-testid=segment]", timeout=60000)
    time.sleep(1)
    n=page.locator("[data-testid=segment]").count()
    ok("segments appear after job (2 speech + silence + sound)", n>=4, n)
    txt=page.locator("body").inner_text()
    ok("transcript text shown", "hello from mock" in page.locator("textarea").first.input_value() or any("hello from mock" in t for t in [page.locator('textarea').nth(i).input_value() for i in range(page.locator('textarea').count())]))
    ok("ghost text absent", "ghost text" not in page.content())
    ok("honesty note about unclassified sound", "ไม่เดา" in txt)
    ok("no overflow audio page", overflow()); page.screenshot(path=f"{SH}/m_audio.png", full_page=True)
    # edit text
    ta=page.locator("textarea[aria-label^='ข้อความ segment']").first
    ta.fill("แก้ข้อความเอง"); page.keyboard.press("Tab"); time.sleep(0.8)
    segs=api(f"/projects/{pid}/transcript")["segments"]
    ok("edit persisted + marked edited", any(s["text"]=="แก้ข้อความเอง" and s["edited"] for s in segs))
    # add segment
    before=len(segs); page.click("button:has-text('เพิ่มที่')"); time.sleep(1)
    ok("manual segment added", len(api(f"/projects/{pid}/transcript")["segments"])==before+1)
    # invalid time shows error / reverts
    page.fill("input[aria-label^='สิ้นสุด segment']:visible >> nth=0","99:00"); page.keyboard.press("Tab"); time.sleep(0.5)
    ok("time beyond duration rejected client-side (reverts)", page.locator("input[aria-invalid=true]").count()==1)
    # filter
    page.check("text=เฉพาะเสียงพูด >> input"); time.sleep(0.3)
    sp=sum(1 for s in api(f"/projects/{pid}/transcript")["segments"] if s["kind"]=="speech")
    ok("speech-only filter shows only speech", page.locator("[data-testid=segment]").count()==sp, (page.locator("[data-testid=segment]").count(), sp))
    page.uncheck("text=เฉพาะเสียงพูด >> input")
    # apply to scenes
    page.click("button:has-text('เติมลง Scene')"); page.wait_for_selector("[role=status]:has-text('เติมบทพูด')")
    sc=api(f"/projects/{pid}/scenes")["scenes"]
    ok("scene audio/dialogue filled", sc[0]["data"]["dialogue"] and "ช่วงเงียบ" in sc[1]["data"]["audio"], json.dumps(sc[1]["data"], ensure_ascii=False)[:200])
    # rerun asks confirm
    page.click("button:has-text('เริ่มถอดเสียง')"); page.wait_for_selector("[role=dialog]:has-text('แทนที่ผลถอดเสียงเดิม'), [role=alertdialog]:has-text('แทนที่ผลถอดเสียงเดิม')")
    ok("re-run asks confirmation before replacing", True)
    page.click("button:has-text('ยกเลิก')")
    # storyboard
    page.goto(BASE+f"/projects/{pid}/storyboard"); page.wait_for_selector("[data-testid=board-scene]")
    ok("storyboard shows 3 scenes", page.locator("[data-testid=board-scene]").count()==3)
    for i in range(3): page.locator("[data-testid=board-scene]").nth(i).scroll_into_view_if_needed(); time.sleep(0.6)
    ok("storyboard images load", page.evaluate("[...document.querySelectorAll('[data-testid=board-scene] img')].every(i=>i.complete && i.naturalWidth>0)"))
    page.fill("textarea[aria-label='คำอธิบาย (Scene 2)']","ฉากกลางแก้เอง"); page.keyboard.press("Tab"); time.sleep(0.8)
    ok("storyboard edit persists", api(f"/projects/{pid}/scenes")["scenes"][1]["data"]["description"]=="ฉากกลางแก้เอง")
    page.fill("input[aria-label='เวลาที่จะแบ่ง Scene']","00:02.00"); page.keyboard.press("Tab")
    page.click("button:has-text('เพิ่ม Scene (แบ่ง ณ เวลานี้)')"); page.wait_for_selector("text=Scene 4")
    ok("add scene via split -> 4 scenes", page.locator("[data-testid=board-scene]").count()==4)
    page.click("[data-testid=board-scene] >> nth=1 >> button:has-text('ลบ')"); page.click("[role=alertdialog] >> button:has-text('ลบ Scene')"); time.sleep(0.8)
    ok("delete scene -> 3 scenes", page.locator("[data-testid=board-scene]").count()==3)
    ok("no overflow storyboard", overflow()); page.screenshot(path=f"{SH}/m_board.png", full_page=True)
    # characters reference
    ch=post(f"/projects/{pid}/characters", {"name":"ตัวละครทดสอบ"})["entity"]
    page.goto(BASE+f"/projects/{pid}/characters"); page.wait_for_selector("[data-testid=entity-card]")
    page.click("button:has-text('เลือกภาพอ้างอิง')"); page.wait_for_selector("[role=dialog] [role=option]")
    page.click("[role=option] >> nth=2"); page.wait_for_selector("[data-testid=crop-area]")
    box=page.locator("[data-testid=crop-area]").bounding_box()
    page.mouse.move(box["x"]+box["width"]*0.2, box["y"]+box["height"]*0.2); page.mouse.down(); page.mouse.move(box["x"]+box["width"]*0.7, box["y"]+box["height"]*0.8, steps=5); page.mouse.up()
    ok("crop box drawn", page.locator("[data-testid=crop-box]").count()==1)
    page.screenshot(path=f"{SH}/m_crop.png")
    page.click("[role=dialog] button:has-text('บันทึกเป็นภาพอ้างอิง')"); page.wait_for_selector("img[alt^='ภาพอ้างอิง']")
    e=api(f"/projects/{pid}/characters")["entities"][0]
    c=e["data"]["reference"]["crop"]
    ok("reference saved with source=video-frame & crop ~0.2..0.7", e["data"]["reference"]["source"]=="video-frame" and c and abs(c["x"]-0.2)<0.05 and abs(c["w"]-0.5)<0.06, json.dumps(e["data"]["reference"]))
    ok("reference image loads in card", page.evaluate("(()=>{const i=document.querySelector('img[alt^=\"ภาพอ้างอิง\"]');return i.complete&&i.naturalWidth>0})()"))
    page.click("button:has-text('ลบภาพ')"); page.wait_for_selector("text=ยังไม่มีภาพอ้างอิง")
    ok("reference removed", True)
    ok("no overflow characters", overflow())
    # no-audio video
    page.goto(BASE+"/new"); page.fill("input[placeholder^='เช่น']","no audio"); page.click("button:has-text('สร้างและไปอัปโหลดวิดีโอ')")
    page.wait_for_selector("text=ลากวิดีโอมาวาง"); page.set_input_files("input[type=file]", f"{FX}/still.mp4"); page.wait_for_selector("h2:has-text('ข้อมูลวิดีโอ')", timeout=30000)
    pid2=api("/projects")["projects"][0]["id"]
    page.goto(BASE+f"/projects/{pid2}/audio"); page.wait_for_selector("text=วิดีโอนี้ไม่มีแทร็กเสียง")
    ok("no-audio video handled with clear message", page.locator("button:has-text('เริ่มถอดเสียง')").count()==0)
    # nav labels no phase badge for built pages
    b.close()
bad=[e for e in errs if "Failed to load resource" not in e]
print("console errors (non-4xx):", bad)
print(f"\n{sum(1 for _,c in res if c)}/{len(res)} PASS")
for n,c in res:
    if not c: print("FAILED:",n)
