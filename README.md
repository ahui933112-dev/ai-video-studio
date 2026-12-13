# AI Video Recreation Studio

อัปโหลดวิดีโอ → ตัดเฟรม/แบ่งซีน → วิเคราะห์ด้วย AI → Storyboard + ตัวละคร/วัตถุอ้างอิง → Prompt สำหรับสร้างวิดีโอใหม่ → เทียบวิดีโอที่สร้างใหม่กับต้นฉบับ → ส่งออก

> ระบบนี้ **ไม่ได้เชื่อมต่อ Veo / Kling / Runway** มันสร้าง Prompt ให้คัดลอกไปใช้เอง และไม่สร้างวิดีโอให้
> ทุกฟิลด์จาก AI ติดป้ายว่า `observed` (เห็นในภาพ) / `inferred` (AI อนุมาน) / `unknown` / `unspecified`

## สถานะ

| ส่วน | สถานะ |
|---|---|
| P1 อัปโหลด + metadata | ใช้งานได้ ทดสอบแล้ว |
| P2 FFmpeg ตัดเฟรม / PySceneDetect แบ่งซีน | ใช้งานได้ ทดสอบแล้ว |
| P3 AI วิเคราะห์เฟรม/ซีน + ติดตามตัวละคร | ทดสอบกับ mock API server เท่านั้น (ดู "สิ่งที่ยังไม่ได้ทดสอบกับของจริง") |
| P4 เสียง/Transcript/Storyboard/ภาพอ้างอิง | ทดสอบ Transcript แบบ API กับ mock; Whisper ในเครื่องยังไม่ได้ทดสอบจริง |
| P5 Prompt Generator/Improver (generic/veo/kling/runway) | ทดสอบแล้ว (Improver ใช้ mock) |
| P6 Recreation Checker / Timeline / Export | ทดสอบแล้ว (Checker เป็นสถิติด้วย OpenCV ไม่ใช้ AI) |
| P7 บัญชีผู้ใช้ / แยกข้อมูล / ความปลอดภัย | ทดสอบแล้ว (API 108 ข้อ + UI 29 ข้อ) |

## ติดตั้งและรัน

ต้องมี: Node ≥ 22.13, FFmpeg + ffprobe, Python 3 พร้อม `scenedetect[opencv] opencv-python-headless numpy faster-whisper`

```bash
npm install
cd web && npx vite build && cd ..     # สร้าง web/dist (เซิร์ฟเวอร์เสิร์ฟให้เอง)
cd server && npx tsx src/index.ts      # http://localhost:8787  (เปิด Worker ให้เองเป็นอีก process)
```

พัฒนา: `npm run dev:server` และ `npm run dev:web` (Vite proxy `/api` ไป :8787)
Production: `npm run build` แล้ว `npm start`

ครั้งแรกให้สมัครบัญชีที่หน้าเว็บ (ไม่มีบัญชีเริ่มต้น). ใช้คนเดียวบนเครื่องตัวเอง ตั้ง `AUTH_DISABLED=1` เพื่อข้ามการล็อกอิน

## ตัวแปรสภาพแวดล้อม

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `PORT` | 8787 | พอร์ต |
| `DATA_DIR` | `server/data` | ฐานข้อมูล SQLite + ไฟล์ทั้งหมด |
| `MAX_UPLOAD_MB` | 2048 | ขนาดอัปโหลดสูงสุด |
| `AUTH_DISABLED` | ปิด | `1` = ผู้ใช้เดียว ไม่ต้องล็อกอิน (อย่าเปิดบนอินเทอร์เน็ต) |
| `REGISTRATION_OPEN` | เปิด | `0` = ปิดรับสมัครใหม่ |
| `SESSION_DAYS` | 14 | อายุเซสชัน |
| `COOKIE_SECURE` | อัตโนมัติ | `1` บังคับ cookie แบบ Secure (ใช้เมื่ออยู่หลัง HTTPS proxy) |
| `AUTH_RATE_LIMIT` | 20 | จำนวนคำขอ login/register ต่อ 15 นาทีต่อ IP |
| `CORS_ORIGINS` | `http://localhost:5173` | origin ที่อนุญาต (คั่นด้วยจุลภาค) |
| `SECRETS_KEY` | สร้างไฟล์ `DATA_DIR/.secret` | กุญแจเข้ารหัส API key ในฐานข้อมูล |
| `FFMPEG_PATH` `FFPROBE_PATH` `PYTHON_PATH` | ค้นหาใน PATH | ตำแหน่งเครื่องมือ |
| `JOB_LIMIT_NORMAL_H` / `_HARD_H` / `_EXTREME_H` | 4 / 10 / 24 | เพดานเวลาต่องาน ตามความยาก (ดูด้านล่าง) |
| `WORKER_MODE=external` | — | ไม่เปิด Worker ในโปรเซสเดียวกัน (รัน `src/worker.ts` แยกเอง) |

### เพดานเวลาของงาน

งานที่รันนานเกินเพดานจะถูกหยุดและแจ้งสถานะ error: งานปกติ 4 ชม., งานยาก 10 ชม., งานหนักมาก/คลิปยาว 24 ชม. ตัวเลขตั้งได้ด้วย `JOB_LIMIT_*_H`
(ตีความจากคำสั่ง "ปกติ 2–4, ยากมาก 8–10, โคตรยาก/คลิปยาว 24 ชม." — เพดานบนของแต่ละระดับ)

### ตรวจความพร้อมบนเครื่องคุณ

`node server/scripts/selfcheck.mjs` ตรวจ FFmpeg, ไลบรารี Python, โหลด Whisper จริง, Ollama และ (ถ้าตั้ง `GEMINI_API_KEY`) คีย์ Gemini — ไม่ใช้บริการเสียเงิน

## ความปลอดภัย (สิ่งที่ทำจริง)

- รหัสผ่านเก็บเป็น scrypt hash; เซสชันเก็บเฉพาะ SHA-256 ของ token; cookie `HttpOnly` + `SameSite=Lax` (+`Secure` เมื่อเป็น HTTPS)
- ล็อกอินผิด 6 ครั้งต่ออีเมล → ล็อก 15 นาที (เก็บในหน่วยความจำ รีสตาร์ตแล้วรีเซ็ต) + rate limit ต่อ IP
- ตรวจ Origin ของคำขอที่เปลี่ยนข้อมูล, CSP แบบ self-only, `nosniff`, HSTS (production)
- ข้อมูลทุกตารางผูกกับผู้ใช้; คนอื่นเปิดข้อมูลของคุณได้ 404 (ทดสอบทุกกลุ่ม endpoint รวมไฟล์วิดีโอ/เฟรม/ส่งออก)
- API key เข้ารหัส AES-256-GCM ไม่ส่งกลับเบราว์เซอร์ ไม่อยู่ใน log; กัน SSRF ตอนเรียก provider
- Provider แบบเสียเงินถูกเรียกเมื่อผู้ใช้อนุมัติเป็นรายครั้งเท่านั้น
- ลบบัญชี = ลบโปรเจกต์ ไฟล์ วิดีโอ ผลวิเคราะห์ provider ประวัติ ทั้งหมด

ถ้าใช้งานบนอินเทอร์เน็ต ต้องมี HTTPS (reverse proxy) และสำรอง `DATA_DIR` รวมไฟล์ `.secret`

## ข้อจำกัดที่ต้องรู้

- **Recreation Checker เป็นการเทียบสถิติ** (SSIM/สี/แสง/การเคลื่อนไหว/เสียงเชิงระดับ) ไม่ได้ตรวจว่าตัวละครหน้าตาเหมือน มุมกล้องถูก ความหมายตรง หรือเนื้อหาเสียงตรง และยังไม่ได้ทดสอบเทียบกับคะแนนมนุษย์ การจัดเวลาเป็นแบบสัดส่วนความยาว + ค่าเลื่อนที่ผู้ใช้ใส่
- Storyboard เรียงตามเวลา ไม่มีการลากสลับลำดับซีน
- ยังไม่มีการเสนอกรอบครอปภาพอ้างอิงด้วย AI (ครอปเองได้)
- ช่วงความยาวคลิปของแต่ละแพลตฟอร์มเป็นค่าประมาณ ตรวจกับเอกสารของแพลตฟอร์มก่อนใช้
- "ทำสำเนาโปรเจกต์" คัดลอกวิดีโอ เฟรม ซีน การวิเคราะห์ ตัวละคร/วัตถุ+ภาพอ้างอิง transcript และ prompt แต่ **ไม่** คัดลอก job, วิดีโอที่สร้างใหม่ และผลเทียบ
- โควตา/เงื่อนไข Free tier ของ provider เปลี่ยนได้ ระบบไม่รับรองว่าฟรีตลอด ตรวจกับผู้ให้บริการเอง

## สิ่งที่ยังไม่ได้ทดสอบกับของจริง

Sandbox ที่พัฒนาไม่ออกอินเทอร์เน็ตไปยัง HuggingFace / Ollama / Gemini ดังนั้นสิ่งต่อไปนี้ยัง **ไม่เคยรันกับบริการจริง**:

- Whisper ในเครื่อง (ต้องดาวน์โหลดโมเดลครั้งแรก — ถ้าโหลดไม่ได้ ระบบแจ้งข้อผิดพลาดชัดเจน ไม่สร้างข้อความปลอม)
- Ollama (โมเดลภาพในเครื่อง) และ Gemini / OpenAI-compatible API จริง — ทดสอบกับ mock server ที่เลียนรูปแบบ API เท่านั้น ผลวิเคราะห์จริงอาจต่างจากที่เห็นในการทดสอบ ควรลองกับคลิปสั้นและตรวจผลเอง
- การ deploy บน Supabase / Cloudflare **ยังไม่ได้ทำ** (ดูหัวข้อถัดไป)

## ย้ายไป Supabase / Cloudflare

ยังเป็น SQLite + ไฟล์ในดิสก์ (Node + Worker 2 process). ทางย้ายที่ออกแบบไว้:

- การเข้าถึงข้อมูลทั้งหมดอยู่ใน `server/src/repo.ts`, `scenesRepo.ts`, `entities.ts`, `transcriptRepo.ts`, `checker/repo.ts`, `ai/*` และ `routes/auth.ts` → เปลี่ยนเป็น Postgres ได้ที่ชั้นนี้ (มีจุดที่ใช้ไวยากรณ์เฉพาะ SQLite เช่น `INSERT OR REPLACE`, `substr`, `DatabaseSync`)
- ไฟล์ใน `DATA_DIR` ย้ายไป Supabase Storage ได้ผ่านชั้น path ใน `media.ts`
- เว็บ (`web/dist`) ขึ้น Cloudflare Pages ได้ และตั้ง proxy `/api` ไปยัง Backend
- Video Processing Worker ต้องรันบนเครื่องที่มี FFmpeg/Python (ไม่ใช่ Cloudflare Workers)
- การแยกผู้ใช้ตอนนี้ทำในแอป (`user_id` + AsyncLocalStorage); ถ้าย้ายไป Supabase ควรเพิ่ม Row Level Security เป็นชั้นที่สอง

## ทดสอบ

ต้องเริ่มเซิร์ฟเวอร์ด้วย DB ว่างทุกครั้ง (provider ที่ค้างจากรอบก่อนทำให้ผลเพี้ยน) และรัน mock AI: `node tests/mock-ai/server.mjs` (:9911, เฉพาะการทดสอบ)

```bash
# โหมดไม่ล็อกอิน: AUTH_DISABLED=1 DATA_DIR=/tmp/x npx tsx server/src/index.ts
node tests/phase3_api.mjs ; node tests/phase4_api.mjs ; node tests/phase5_api.mjs
node tests/phase6_checker_api.mjs ; node tests/phase6_export_api.mjs
python3 -I tests/e2e/phase1_e2e.py   # และ p2.py … p6.py  (Playwright + Chrome, จอ 390px)

# โหมดบัญชี (ไม่ตั้ง AUTH_DISABLED, ตั้ง AUTH_RATE_LIMIT=1000):
DATA_DIR=/tmp/x SERVER_LOG=/tmp/srv.log node tests/phase7_auth_api.mjs
python3 -I tests/e2e/p7_auth_e2e.py
```

ไฟล์วิดีโอทดสอบ (`/tmp/fx/*.mp4`) สร้างด้วย FFmpeg ตอนพัฒนาและ **ยังไม่ได้เก็บสคริปต์สร้างไว้ใน repo** ต้องสร้างเองก่อนรันชุดทดสอบ (ต้องมีวิดีโอ 3 ซีนสี/เสียงต่างกันราว 12 วินาที)
