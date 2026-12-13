import time, json, urllib.request
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; FX="/tmp/fx"; SH="/tmp/shots"
res=[]; errs=[]
def ok(n,c,x=""):
    res.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n, x)
def api(path):
    return json.load(urllib.request.urlopen(BASE+"/api"+path))
with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    page=ctx.new_page()
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("response", lambda r: print("   HTTP", r.status, r.url.replace(BASE,"")) if r.status>=400 else None)
    overflow=lambda: page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    # settings empty
    page.goto(BASE+"/settings"); page.wait_for_selector("text=ยังไม่มี Provider")
    ok("settings empty state", True); ok("no overflow settings", overflow())
    # add provider
    page.click("main >> button:has-text('เพิ่ม Provider')"); page.wait_for_selector("[role=dialog]")
    page.select_option("[role=dialog] select >> nth=0","custom")
    page.fill("[role=dialog] label:has-text('ชื่อที่แสดง') input","Mock Free")
    page.fill("[role=dialog] label:has-text('Base URL') input","http://localhost:9911/free/v1")
    page.fill("[role=dialog] input[type=password]","test-key-1234567890")
    page.select_option("[role=dialog] label:has-text('ประเภทค่าใช้จ่าย') select","free")
    page.fill("[role=dialog] label:has-text('โควตาสูงสุดต่อวัน') input","50")
    page.click("[role=dialog] button:has-text('ดึงรายชื่อโมเดล')")
    page.wait_for_selector("text=/พบ \\d+ โมเดล/", timeout=15000); ok("model list fetched", True)
    page.fill("[role=dialog] input[list=models]","vision-ok")
    page.click("[role=dialog] button:has-text('บันทึก')"); page.wait_for_selector("[role=dialog]", state="detached")
    page.wait_for_selector("text=Mock Free")
    pv=api("/providers")["providers"]
    ok("only one provider saved (no dup from model fetch)", len(pv)==1, [x['name'] for x in pv])
    ok("provider enabled with model vision-ok after save", pv[0]["enabled"] and pv[0]["model"]=="vision-ok", pv[0].get("enabled"))
    ok("api key not in page HTML", "test-key-1234567890" not in page.content() and pv[0]["keyLast4"]=="7890")
    page.click("button:has-text('ทดสอบการเชื่อมต่อ')"); page.wait_for_selector("[role=status]:has-text('ms')", timeout=15000)
    ok("connection test shows result", page.locator("[role=status]:has-text('ms')").count()==1, page.locator("[role=status]:has-text('ms')").inner_text()[:80])
    ok("no overflow settings w/ provider", overflow())
    page.screenshot(path=f"{SH}/m_settings.png", full_page=True)
    # global settings persist
    page.fill("label:has-text('จำนวนเฟรมสูงสุดต่อการรัน') input","77"); page.keyboard.press("Tab"); time.sleep(0.8)
    ok("global setting saved", api("/ai/settings")["settings"]["maxFramesPerRun"]==77)
    page.fill("label:has-text('จำนวนเฟรมสูงสุดต่อการรัน') input","100"); page.keyboard.press("Tab"); time.sleep(0.6)
    # project
    page.goto(BASE+"/new"); page.fill("input[placeholder^='เช่น']","P3 test"); page.click("button:has-text('สร้างและไปอัปโหลดวิดีโอ')")
    page.wait_for_selector("text=ลากวิดีโอมาวาง"); page.set_input_files("input[type=file]", f"{FX}/scenes3.mp4"); page.wait_for_selector("h2:has-text('ข้อมูลวิดีโอ')", timeout=30000)
    page.goto(BASE+"/frames"); page.wait_for_selector("text=ยังไม่ได้แยกเฟรม")
    ok("dashboard-free: AI buttons hidden before frames", page.locator("button:has-text('วิเคราะห์ทั้งหมดด้วย AI')").count()==0)
    page.click("button:has-text('ทุก 1 วินาที')"); page.click("button:has-text('เริ่มแยกเฟรม')")
    page.wait_for_selector("text=9 เฟรม", timeout=30000)
    # analyze selected frames
    page.click("button:has-text('เลือกทั้งหน้า')")
    page.click("button:has-text('วิเคราะห์ที่เลือกด้วย AI')"); page.wait_for_selector("[role=dialog]:has-text('เรียก API สูงสุด')")
    txt=page.locator("[role=dialog]").inner_text()
    ok("dialog preview shows counts & provider", "เลือก 9 เฟรม" in txt and "Mock Free" in txt, txt[txt.find('เลือก'):txt.find('เลือก')+120].replace("\n"," "))
    ok("no overflow dialog", overflow())
    page.screenshot(path=f"{SH}/m_dialog.png")
    page.click("[role=dialog] >> button:has-text('เริ่มวิเคราะห์')")
    t0=time.time()
    while time.time()-t0<60:
        if len(api(f"/projects/{api('/projects')['projects'][0]['id']}/frame-analysis")["analyzed"])>=9: break
        time.sleep(1)
    pid=api('/projects')['projects'][0]['id']
    ok("9 frames analyzed (persisted)", len(api(f"/projects/{pid}/frame-analysis")["analyzed"])==9)
    page.reload(); page.wait_for_selector("img[src*='/thumb']")
    ok("analyzed badges survive reload", page.locator("li:has(img) svg.lucide-sparkles").count()>=9, page.locator("li:has(img) svg.lucide-sparkles").count())
    page.click("button[aria-label^='เปิดเฟรม 2']"); page.wait_for_selector("[aria-label='ผลวิเคราะห์ด้วย AI'] >> text=test pattern")
    vt=page.locator("[aria-label='ผลวิเคราะห์ด้วย AI']").inner_text()
    ok("viewer shows analysis w/ basis labels", "สังเกตเห็นจากภาพ" in vt and "AI คาดการณ์" in vt and "ไม่ใช่ข้อเท็จจริงที่ยืนยันแล้ว" in vt)
    ok("camera movement not claimed as observed (single frame)", "การเคลื่อนไหวกล้อง" in vt)
    page.screenshot(path=f"{SH}/m_viewer_ai.png")
    page.keyboard.press("Escape")
    # scenes
    page.goto(BASE+"/scenes"); page.wait_for_selector("text=ยังไม่มี Scene"); page.click("button:has-text('ตรวจจับ Scene')"); page.wait_for_selector("text=Scene 3", timeout=60000)
    page.click("button:has-text('วิเคราะห์ Scene ทั้งหมดด้วย AI')"); page.wait_for_selector("[role=dialog]:has-text('วิเคราะห์ 3 Scene')")
    page.click("[role=dialog] >> button:has-text('เริ่มวิเคราะห์')")
    t0=time.time()
    while time.time()-t0<60:
        sc=api(f"/projects/{pid}/scenes")["scenes"]
        if all(s["data"].get("ai") for s in sc): break
        time.sleep(1)
    page.wait_for_selector("text=วิเคราะห์ Scene ด้วย AI >> .. >> text=/เสร็จสิ้น|วิเคราะห์/", timeout=5000)
    sc=api(f"/projects/{pid}/scenes")["scenes"]
    ok("3 scenes have AI data", all(s["data"].get("ai") for s in sc))
    page.click("li[id^=scene-] >> nth=0 >> button:has-text('รายละเอียด Scene')")
    t=page.locator("li[id^=scene-] >> nth=0").inner_text()
    ok("scene detail shows AI text + basis badge + provider", "scene with" in t and "สังเกตเห็นจากภาพ" in t and "Mock Free" in t)
    # user edit -> badge
    ta=page.locator("li[id^=scene-] >> nth=0 >> textarea >> nth=0"); ta.fill("แก้เอง"); page.keyboard.press("Tab"); time.sleep(0.8)
    ok("edited field shows 'ผู้ใช้แก้ไข'", "ผู้ใช้แก้ไข" in page.locator("li[id^=scene-] >> nth=0").inner_text())
    ok("no overflow scenes AI", overflow())
    page.screenshot(path=f"{SH}/m_scene_ai.png", full_page=True)
    # characters
    page.goto(BASE+"/characters"); page.wait_for_selector("[data-testid=entity-card]")
    ok("one character C1 across 3 scenes", page.locator("[data-testid=entity-card]").count()==1 and "C1" in page.locator("[data-testid=entity-card]").inner_text())
    ok("appearances shown (3 scenes)", "ปรากฏใน 3 Scene" in page.locator("[data-testid=entity-card]").inner_text())
    page.fill("input[aria-label='ชื่อ C1']","สมชาย"); page.keyboard.press("Tab"); time.sleep(0.8)
    page.fill("textarea[aria-label^='เสื้อผ้า']","เสื้อแดง"); page.keyboard.press("Tab"); time.sleep(0.8)
    page.reload(); page.wait_for_selector("[data-testid=entity-card]")
    ok("character edit persists", page.input_value("input[aria-label='ชื่อ C1']")=="สมชาย" and page.input_value("textarea[aria-label^='เสื้อผ้า']")=="เสื้อแดง")
    ok("user-edited badge", "ผู้ใช้แก้ไข" in page.locator("[data-testid=entity-card]").inner_text())
    page.fill("input[aria-label='ชื่อตัวละครใหม่']","ตัวประกอบ"); page.click("button:has-text('เพิ่ม')"); page.wait_for_selector("[data-testid=entity-card] >> text=เพิ่มเอง")
    ok("manual character added as C2", page.locator("[data-testid=entity-card]").count()==2)
    page.select_option("select[aria-label='รวม C2 เข้ากับ']", index=1); page.click("[data-testid=entity-card] >> nth=1 >> button:has-text('รวม')")
    time.sleep(0.8); ok("merge C2 into C1", page.locator("[data-testid=entity-card]").count()==1)
    ok("no overflow characters", overflow()); page.screenshot(path=f"{SH}/m_chars.png", full_page=True)
    page.goto(BASE+"/objects"); page.wait_for_selector("[data-testid=entity-card]"); ok("objects page shows O1", "O1" in page.locator("body").inner_text())
    page.click("[data-testid=entity-card] >> button:has-text('ลบ')"); page.click("[role=alertdialog] >> button:has-text('ลบ')"); page.wait_for_selector("text=ยังไม่มีวัตถุ")
    ok("object deleted", True)
    # dashboard status
    page.goto(BASE+"/"); page.wait_for_selector("text=AI Vision")
    ok("dashboard AI status real", page.locator("text=ทดสอบผ่าน 1/1 ราย").count()==1)
    # paid flow: disable free, add paid
    pv=api("/providers")["providers"][0]["id"]
    page.goto(BASE+"/settings"); page.wait_for_selector("text=Mock Free")
    page.click("label:has-text('เปิดใช้') input"); time.sleep(0.6)
    ok("provider disabled via toggle", api("/providers")["providers"][0]["enabled"]==False)
    page.click("main >> button:has-text('เพิ่ม Provider')"); page.select_option("[role=dialog] select >> nth=0","custom")
    page.fill("[role=dialog] label:has-text('ชื่อที่แสดง') input","Mock Paid"); page.fill("[role=dialog] label:has-text('Base URL') input","http://localhost:9911/paid/v1")
    page.fill("[role=dialog] input[type=password]","test-key-1234567890"); page.fill("[role=dialog] input[list=models]","vision-ok")
    page.click("[role=dialog] button:has-text('บันทึก')"); page.wait_for_selector("text=Mock Paid")
    ok("paid badge shown", page.locator("text=มีค่าใช้จ่าย").count()>=1)
    before=api("/ai/usage")["summary"]
    page.goto(BASE+"/frames"); page.wait_for_selector("img[src*='/thumb']")
    page.click("button[aria-label^='เปิดเฟรม 3']"); page.click("[role=dialog] >> button:has-text('วิเคราะห์ซ้ำ')")
    page.wait_for_selector("[role=dialog]:has-text('เรียก API สูงสุด'), [role=dialog]:has-text('ไม่มี Provider')", timeout=10000)
    page.check("[role=dialog] >> text=วิเคราะห์ซ้ำเฟรม >> input") if page.locator("[role=dialog] >> text=วิเคราะห์ซ้ำเฟรม").count() else None
    page.select_option("[role=dialog] select >> nth=1","low")
    page.click("[role=dialog] >> button:has-text('เริ่มวิเคราะห์')")
    page.wait_for_selector("[role=alertdialog]:has-text('อาจมีค่าใช้จ่าย')", timeout=10000)
    ok("paid provider requires explicit approval prompt", True)
    paid_calls=lambda: sum(s["totalCalls"] for s in api("/ai/usage")["summary"] if s["name"]=="Mock Paid")
    ok("no paid call before approval", paid_calls()==0, paid_calls())
    page.screenshot(path=f"{SH}/m_approval.png")
    page.click("[role=alertdialog] >> button:has-text('ไม่อนุมัติ')"); time.sleep(1.5)
    ok("declined -> still no paid call", paid_calls()==0)
    page.click("[role=dialog] >> button:has-text('เริ่มวิเคราะห์')"); page.click("[role=alertdialog] >> button:has-text('อนุมัติสำหรับงานนี้')")
    t0=time.time()
    while time.time()-t0<30 and paid_calls()==0: time.sleep(1)
    ok("approved -> paid provider called", paid_calls()>=1, paid_calls())
    page.goto(BASE+"/settings"); page.wait_for_selector("text=การใช้งานและค่าใช้จ่าย")
    ok("usage history lists calls", page.locator("text=สำเร็จ").count()>=1)
    ok("usage table shows both providers", page.locator("td:has-text('Mock Paid')").count()==1 and page.locator("td:has-text('Mock Free')").count()==1)
    # delete provider
    page.click("li:has-text('Mock Paid') >> button:has-text('ลบ')"); page.click("[role=alertdialog] >> button:has-text('ลบ')"); time.sleep(0.8)
    ok("provider deleted", len(api("/providers")["providers"])==1)
    b.close()
bad=[e for e in errs if "Failed to load resource" not in e]
print("console errors (non-4xx):", bad)
print(f"\n{sum(1 for _,c in res if c)}/{len(res)} PASS")
for n,c in res:
    if not c: print("FAILED:",n)
