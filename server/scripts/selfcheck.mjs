// ตรวจความพร้อมบนเครื่องของคุณ: node scripts/selfcheck.mjs  (ตัวเลือก: GEMINI_API_KEY=... , WHISPER_MODEL=tiny)
// ไม่เรียก API ที่เสียเงิน และไม่ส่งข้อมูลวิดีโอไปไหน Gemini จะถูกเรียกเฉพาะเมื่อตั้ง GEMINI_API_KEY (ส่งคำถามข้อความสั้น ๆ 1 ครั้ง)
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const py = process.env.PYTHON_PATH ?? 'python3', ff = process.env.FFMPEG_PATH ?? 'ffmpeg';
let bad = 0; const row = (ok, name, note = '') => { if (ok === false) bad++; console.log(`${ok === null ? 'SKIP' : ok ? ' OK ' : 'FAIL'}  ${name}${note ? ' — ' + note : ''}`); };
const run = (c, a, t = 600000) => spawnSync(c, a, { encoding: 'utf8', timeout: t });

row(Number(process.versions.node.split('.')[0]) >= 22, 'Node >= 22.13', process.version);
let r = run(ff, ['-version']); row(r.status === 0, 'FFmpeg', r.status === 0 ? r.stdout.split('\n')[0] : 'ไม่พบ ติดตั้ง ffmpeg หรือตั้ง FFMPEG_PATH');
for (const m of ['cv2', 'numpy', 'scenedetect', 'faster_whisper']) { r = run(py, ['-c', `import ${m}`]); row(r.status === 0, `Python: ${m}`, r.status === 0 ? '' : 'pip install scenedetect[opencv] opencv-python-headless numpy faster-whisper'); }

// Whisper จริง: สร้างเสียงเงียบ 2 วิ แล้วโหลดโมเดล (ครั้งแรกจะดาวน์โหลดโมเดล)
const wav = path.join(os.tmpdir(), 'selfcheck.wav'); run(ff, ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '2', wav]);
const model = process.env.WHISPER_MODEL ?? 'tiny';
r = run(py, [path.join(import.meta.dirname, '..', 'py', 'transcribe.py'), '--audio', wav, '--model', model], 900000);
row(r.status === 0, `Whisper ในเครื่อง (โมเดล ${model})`, r.status === 0 ? 'โหลดโมเดลและถอดเสียงได้' : (r.stdout + r.stderr).trim().split('\n').slice(-1)[0].slice(0, 200));

// Ollama
try {
  const j = await (await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(4000) })).json();
  const names = (j.models ?? []).map((m) => m.name);
  const vis = names.filter((n) => /llava|vision|minicpm-v|moondream|qwen.*vl|gemma3|llama3\.2-vision/i.test(n));
  row(true, 'Ollama ทำงานอยู่', `${names.length} โมเดล`); row(vis.length > 0, 'มีโมเดลที่ดูภาพได้', vis.length ? vis.join(', ') : 'ลอง: ollama pull llava  หรือ  ollama pull qwen2.5vl');
} catch { row(null, 'Ollama', 'ไม่พบที่ localhost:11434 (ไม่จำเป็นถ้าใช้ API อื่น)'); }

// Gemini (ข้อความล้วน 1 ครั้ง) — ทำเมื่อตั้งคีย์เท่านั้น
if (process.env.GEMINI_API_KEY) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=5', { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(10000) });
    row(res.ok, 'Gemini API key', res.ok ? 'ใช้ได้ (ตรวจรายชื่อโมเดล ไม่ได้สร้างเนื้อหา)' : `HTTP ${res.status}`);
  } catch (e) { row(false, 'Gemini API', 'เชื่อมต่อไม่ได้: ' + e.message); }
} else row(null, 'Gemini', 'ข้าม (ตั้ง GEMINI_API_KEY ถ้าต้องการตรวจ)');
console.log(bad ? `\nมี ${bad} รายการที่ต้องแก้ก่อน` : '\nรายการที่ตรวจผ่านทั้งหมด (การวิเคราะห์ภาพจริงยังต้องลองเองในแอปกับคลิปสั้น)'); process.exit(bad ? 1 : 0);
