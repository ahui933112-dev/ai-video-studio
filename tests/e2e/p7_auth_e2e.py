# Phase 7 UI: เข้าสู่ระบบ/สมัคร/ออก/เปลี่ยนรหัส/ลบบัญชี บนมือถือ 390px (เซิร์ฟเวอร์ต้องไม่ตั้ง AUTH_DISABLED)
import os, json
from playwright.sync_api import sync_playwright
BASE="http://localhost:8787"; FX="/tmp/fx"; SH="/tmp/shots"; os.makedirs(SH, exist_ok=True)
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

    page.goto(BASE); page.wait_for_selector("main h1:has-text('เข้าสู่ระบบ'), h1:has-text('เข้าสู่ระบบ')")
    ok("logged-out user sees login page, not the app", page.locator("nav[aria-label='เมนูหลัก']").count()==0)
    ok("no h-overflow on login (mobile)", overflow())
    ok("email/password fields are labelled", page.get_by_label("อีเมล").count()==1 and page.get_by_label("รหัสผ่าน", exact=False).count()>=1)
    ok("password manager hints (autocomplete)", page.locator("input[autocomplete=email]").count()==1 and page.locator("input[autocomplete=current-password]").count()==1)
    page.screenshot(path=f"{SH}/m_login.png")
    # ตา: แสดง/ซ่อนรหัสผ่าน
    page.fill("input[name=password]", "secret123"); page.click("button[aria-label='แสดงรหัสผ่าน']")
    ok("show password toggle", page.locator("input[name=password]").get_attribute("type")=="text")
    page.click("button[aria-label='ซ่อนรหัสผ่าน']")
    # ผิด
    page.fill("input[name=email]", "ui@test.dev"); page.fill("input[name=password]", "wrongwrong")
    page.click("button[type=submit]"); page.wait_for_selector("[role=alert]")
    ok("wrong login shows inline error (no redirect)", "ไม่ถูกต้อง" in page.locator("[role=alert]").inner_text())
    # สมัคร
    page.click("text=สมัครสมาชิก >> nth=-1") if page.locator("button:has-text('สมัครสมาชิก')").count() else None
    page.wait_for_selector("h1:has-text('สมัครสมาชิก')")
    page.fill("input[name=password]", "short")
    page.click("button[type=submit]")
    ok("short password blocked (client/server) and still on register", page.locator("h1:has-text('สมัครสมาชิก')").count()==1)
    page.fill("input[name=password]", "ui password 123")
    page.click("button[type=submit]")
    page.wait_for_selector("text=ยังไม่มีโปรเจกต์", timeout=10000)
    ok("register -> lands in app (dashboard)", True)
    ok("session cookie is HttpOnly (not readable from JS)", "sid" not in page.evaluate("document.cookie"))
    ck=[c for c in ctx.cookies() if c["name"]=="sid"]
    ok("cookie flags httpOnly + Lax", ck and ck[0]["httpOnly"] and ck[0]["sameSite"]=="Lax", ck)

    # ใช้งานจริงผ่าน UI: สร้างโปรเจกต์ + อัปโหลด (ทดสอบ multer ใต้บัญชี)
    page.click("button[aria-label='เปิดเมนู']"); page.wait_for_selector("[role=dialog] nav")
    ok("drawer shows email and logout button", page.locator("[role=dialog]").get_by_text("ui@test.dev").count()==1 and page.locator("[role=dialog] button[aria-label='ออกจากระบบ']").count()==1)
    page.screenshot(path=f"{SH}/m_drawer_auth.png")
    page.click("[role=dialog] nav >> text=New Video Project"); page.wait_for_selector("text=โปรเจกต์วิดีโอใหม่")
    page.fill("input[placeholder^='เช่น']", "โปรเจกต์บัญชี UI")
    page.click("text=สร้างและไปอัปโหลดวิดีโอ"); page.wait_for_selector("text=ลากวิดีโอมาวาง")
    page.set_input_files("input[type=file]", f"{FX}/scenes3.mp4")
    page.wait_for_selector("h2:has-text('ข้อมูลวิดีโอ')", timeout=30000)
    ok("upload under account works", page.locator("[role=alert]").count()==0)
    pid=page.url.split("/projects/")[1].split("/")[0] if "/projects/" in page.url else None
    ok("project id in URL", bool(pid), page.url)

    # reload -> ยังล็อกอินอยู่ (เซสชันคงอยู่)
    page.goto(BASE); page.wait_for_selector("text=โปรเจกต์บัญชี UI")
    ok("session persists across reload; project listed", True)

    # เปลี่ยนรหัสผ่านใน Settings
    page.goto(BASE+"/settings"); page.wait_for_selector("h2:has-text('บัญชี')")
    ok("settings shows account section with email", page.get_by_text("ui@test.dev").count()>=1)
    ok("no h-overflow settings (mobile)", overflow())
    page.fill("input[autocomplete=current-password] >> nth=0", "wrong current")
    page.fill("input[autocomplete=new-password]", "brand new pass 9")
    page.click("button:has-text('เปลี่ยนรหัสผ่าน')"); page.wait_for_selector("[role=alert]:has-text('ไม่ถูกต้อง')")
    ok("change password with wrong current -> inline error", True)
    page.fill("input[autocomplete=current-password] >> nth=0", "ui password 123")
    page.click("button:has-text('เปลี่ยนรหัสผ่าน')"); page.wait_for_selector("[role=status]:has-text('เปลี่ยนรหัสผ่านแล้ว')")
    ok("change password ok", True)
    page.screenshot(path=f"{SH}/m_account.png", full_page=True)

    # เซสชันหมดอายุกลางทาง -> กลับหน้า login
    ctx.clear_cookies()
    page.goto(BASE+"/history"); page.wait_for_selector("h1:has-text('เข้าสู่ระบบ')")
    ok("no cookie -> login page", True)
    # login ด้วยรหัสเก่า ไม่ได้ / ใหม่ได้
    page.fill("input[name=email]", "ui@test.dev"); page.fill("input[name=password]", "ui password 123"); page.click("button[type=submit]")
    page.wait_for_selector("[role=alert]"); ok("old password rejected", True)
    page.fill("input[name=password]", "brand new pass 9"); page.click("button[type=submit]")
    page.wait_for_selector("text=โปรเจกต์บัญชี UI", timeout=10000); ok("login with new password -> projects visible", True)

    # ออกจากระบบจากเมนู
    page.click("button[aria-label='เปิดเมนู']"); page.click("[role=dialog] button[aria-label='ออกจากระบบ']")
    page.wait_for_selector("h1:has-text('เข้าสู่ระบบ')"); ok("logout returns to login", True)
    page.goto(BASE+f"/projects/{pid}/frames"); page.wait_for_selector("h1:has-text('เข้าสู่ระบบ')")
    ok("deep link while logged out -> login (no data leak)", page.locator("text=โปรเจกต์บัญชี UI").count()==0)

    # ผู้ใช้คนที่สอง มองไม่เห็นข้อมูลคนแรก
    page.click("button:has-text('สมัครสมาชิก')"); page.fill("input[name=email]", "ui2@test.dev"); page.fill("input[name=password]", "second user pass 1"); page.click("button[type=submit]")
    page.wait_for_selector("text=ยังไม่มีโปรเจกต์", timeout=10000); ok("second user starts with empty dashboard", True)
    page.goto(BASE+f"/projects/{pid}/frames"); page.wait_for_timeout(1500)
    ok("second user cannot open first user's project page", page.locator("text=โปรเจกต์บัญชี UI").count()==0)

    # ลบบัญชีผู้ใช้ที่สอง
    page.goto(BASE+"/settings"); page.wait_for_selector("h2:has-text('บัญชี')")
    page.click("button:has-text('ลบบัญชีของฉัน')")
    page.fill("[aria-label='ยืนยันลบบัญชี'] input", "wrong"); page.click("button:has-text('ลบถาวร')")
    page.wait_for_selector("[role=alert]:has-text('ไม่ถูกต้อง')"); ok("delete account wrong password -> error, still logged in", True)
    page.fill("[aria-label='ยืนยันลบบัญชี'] input", "second user pass 1"); page.click("button:has-text('ลบถาวร')")
    page.wait_for_selector("h1:has-text('เข้าสู่ระบบ')"); ok("delete account -> back to login", True)
    page.fill("input[name=email]", "ui2@test.dev"); page.fill("input[name=password]", "second user pass 1"); page.click("button[type=submit]")
    page.wait_for_selector("[role=alert]"); ok("deleted account cannot log in", True)

    bad=[e for e in errs if not any(x in e for x in ("401","403","404","409","400","429","Failed to load resource"))]
    ok("no console errors / CSP violations", not bad, bad[:5])
    b.close()
print(f"\n{sum(1 for _,c in res if c)}/{len(res)} passed")
