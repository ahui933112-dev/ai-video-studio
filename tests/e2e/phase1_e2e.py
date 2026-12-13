import os, time, json
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; FX="/tmp/fx"; SH="/tmp/shots"
res=[]; errs=[]
def ok(name, cond, extra=""):
    res.append((name, bool(cond))); print(("PASS " if cond else "FAIL ")+name, extra)

with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, has_touch=True, is_mobile=True)
    page=ctx.new_page()
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
    page.on("pageerror", lambda e: errs.append(str(e)))
    overflow=lambda: page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")

    page.goto(BASE); page.wait_for_selector("text=ยังไม่มีโปรเจกต์")
    ok("dashboard empty state", True); ok("no h-overflow dashboard (mobile)", overflow())
    page.screenshot(path=f"{SH}/m_dashboard.png")
    page.click("button[aria-label='เปิดเมนู']"); page.wait_for_selector("[role=dialog] nav >> text=Project History")
    ok("drawer shows 16 nav items", page.locator("[role=dialog] nav a").count()==16, page.locator("[role=dialog] nav a").count())
    page.screenshot(path=f"{SH}/m_drawer.png")
    page.click("[role=dialog] nav >> text=New Video Project"); page.wait_for_selector("text=โปรเจกต์วิดีโอใหม่")

    # validation: empty name
    page.click("text=สร้างและไปอัปโหลดวิดีโอ"); ok("empty name rejected", page.locator("text=กรุณาตั้งชื่อโปรเจกต์").count()==1)
    page.fill("input[placeholder^='เช่น']", "ทดสอบ E2E")
    page.click("text=สร้างและไปอัปโหลดวิดีโอ"); page.wait_for_selector("text=ลากวิดีโอมาวาง")
    ok("project created -> upload zone", True)

    # client-side rejection
    page.set_input_files("input[type=file]", f"{FX}/fake.mp4.txt" if os.path.exists(f"{FX}/fake.mp4.txt") else "/tmp/server.log")
    page.wait_for_selector("text=รองรับเฉพาะไฟล์"); ok("bad extension rejected client-side", True)
    page.click("text=ลองใหม่")

    # server-side rejection (fake mp4)
    page.set_input_files("input[type=file]", f"{FX}/fake.mp4")
    page.wait_for_selector("text=เนื้อหาไฟล์ไม่ตรงกับชนิด", timeout=10000); ok("fake mp4 rejected by server", True)
    page.screenshot(path=f"{SH}/m_error.png")
    page.click("text=ลองใหม่")

    # cancel test with throttled upload
    cdp=ctx.new_cdp_session(page); cdp.send("Network.enable")
    cdp.send("Network.emulateNetworkConditions", {"offline":False,"latency":50,"downloadThroughput":-1,"uploadThroughput":2*1024*1024})
    page.set_input_files("input[type=file]", f"{FX}/huge.mp4")
    page.wait_for_selector("[role=progressbar]"); time.sleep(2.5)
    pct=page.locator("text=/\\d+%/").first.inner_text()
    ok("progress advances during upload", pct not in ("0%",), pct)
    page.screenshot(path=f"{SH}/m_uploading.png")
    page.click("text=ยกเลิก"); page.wait_for_selector("text=ลากวิดีโอมาวาง")
    ok("cancel returns to idle", True)
    time.sleep(1.5)
    tmp=os.listdir("/tmp/studio-data2/tmp"); ok("no leftover tmp files after cancel", len(tmp)==0, tmp)
    cdp.send("Network.emulateNetworkConditions", {"offline":False,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1})

    # real upload
    page.set_input_files("input[type=file]", f"{FX}/land.mp4")
    page.wait_for_selector("h2:has-text('ข้อมูลวิดีโอ')", timeout=30000)
    ok("upload success shows metadata", page.locator("text=1280×720").count()>=1)
    ok("metadata fps/codec shown", page.locator("text=h264").count()>=1 and page.locator("text=ไม่มีแทร็กเสียง").count()==0)
    ok("no h-overflow analyzer (mobile)", overflow())
    page.wait_for_function("document.querySelector('video') && document.querySelector('video').readyState>=1", timeout=15000)
    dur=page.evaluate("document.querySelector('video').duration"); ok("video element plays real file", abs(dur-3)<0.2, dur)
    page.screenshot(path=f"{SH}/m_analyzer.png", full_page=True)

    # range
    page.fill("input[aria-label='เวลาเริ่ม']", "00:00.50"); page.keyboard.press("Enter")
    page.fill("input[aria-label='เวลาสิ้นสุด']", "00:02.00"); page.keyboard.press("Enter")
    page.click("text=บันทึกช่วง"); page.wait_for_selector("text=บันทึกช่วงวิเคราะห์แล้ว"); ok("range saved", True)
    page.reload(); page.wait_for_selector("text=ข้อมูลวิดีโอ")
    ok("range persists after reload", page.input_value("input[aria-label='เวลาเริ่ม']")=="00:00.50" and page.input_value("input[aria-label='เวลาสิ้นสุด']")=="00:02.00")
    page.fill("input[aria-label='เวลาเริ่ม']", "abc"); page.keyboard.press("Enter")
    ok("invalid time rejected", page.locator("text=รูปแบบเวลาไม่ถูกต้อง").count()==1)

    # history actions
    page.goto(BASE+"/history"); page.wait_for_selector("text=ทดสอบ E2E")
    ok("no h-overflow history (mobile)", overflow())
    page.wait_for_selector("button:has-text('ทำสำเนา')"); page.click("button:has-text('ทำสำเนา')"); page.wait_for_selector("a:has-text('ทดสอบ E2E (copy)')"); ok("duplicate works", True)
    page.fill("input[aria-label='ค้นหาโปรเจกต์']", "copy"); time.sleep(0.8)
    ok("search filters", page.locator("ul.space-y-3 > li").count()==1)
    page.screenshot(path=f"{SH}/m_history.png", full_page=True)
    page.click("button:has-text('เปลี่ยนชื่อ')"); page.fill("input[aria-label='ชื่อโปรเจกต์ใหม่']", "สำเนา renamed"); page.keyboard.press("Enter")
    page.fill("input[aria-label='ค้นหาโปรเจกต์']", "renamed")
    page.wait_for_selector("a:has-text('สำเนา renamed')"); ok("rename works", True)
    page.click("ul.space-y-3 > li >> button:has-text('ลบ')"); page.click("[role=alertdialog] >> button:has-text('ลบถาวร')")
    page.wait_for_selector("text=ไม่พบโปรเจกต์ที่ค้นหา"); ok("delete project works", True)

    # delete video
    page.fill("input[aria-label='ค้นหาโปรเจกต์']", ""); time.sleep(0.6)
    page.click("ul.space-y-3 > li >> button:has-text('เปิด') >> nth=0"); page.wait_for_selector("text=ข้อมูลวิดีโอ")
    page.click("button:has-text('ลบวิดีโอ') >> nth=0"); page.click("[role=alertdialog] >> button:has-text('ลบวิดีโอ')")
    page.wait_for_selector("text=ลากวิดีโอมาวาง"); ok("delete video returns to upload zone", True)

    # placeholder honesty + desktop
    page.goto(BASE+"/no-such-page"); page.wait_for_url(BASE+"/"); ok("unknown route redirects to dashboard (no dead page)", True)
    page.goto(BASE+"/frames"); page.wait_for_selector("main h1:has-text('Frame Explorer')"); ok("project-scoped menu opens project picker", True)
    d=b.new_context(viewport={"width":1440,"height":900}).new_page()
    d.goto(BASE); d.wait_for_selector("text=สถานะระบบ"); d.wait_for_selector("text=FFmpeg")
    d.screenshot(path=f"{SH}/d_dashboard.png")
    d.goto(BASE+"/analyzer"); d.wait_for_selector("text=ข้อมูลวิดีโอ|text=ลากวิดีโอมาวาง", timeout=8000) if False else time.sleep(1.2)
    d.screenshot(path=f"{SH}/d_analyzer.png")
    b.close()

print("\nconsole errors:", errs)
print(f"{sum(1 for _,c in res if c)}/{len(res)} passed")
