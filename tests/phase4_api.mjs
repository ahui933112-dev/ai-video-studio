// ทดสอบ Phase 4 (เสียง/Transcript) ผ่าน HTTP API จริง — ต้องรัน server :8787 และ mock-ai :9911
import fs from 'node:fs';
const B = 'http://localhost:8787/api', M = 'http://localhost:9911', KEY = 'test-key-1234567890';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); };
const j = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {} return { s: r.status, d, t }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = async () => (await fetch(M + '/_stats')).json();
async function waitJob(id, ms = 90000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const { d } = await j('GET', '/jobs/' + id); if (['done', 'error', 'cancelled'].includes(d.job.status)) return d.job; await sleep(300); } throw new Error('job timeout'); }
const upload = async (file, name) => { const p = (await j('POST', '/projects', { name })).d.project; const f = new FormData(); f.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), 'v.mp4'); await fetch(`${B}/projects/${p.id}/video`, { method: 'POST', body: f }); return p.id; };

await fetch(M + '/_reset');
const pid = await upload('/tmp/fx/audio3.mp4', 'p4 audio');
const P = `/projects/${pid}`;
let jb = (await j('POST', P + '/extract', { mode: 'interval', interval: 1 })).d.job; await waitJob(jb.id);
let sc = await j('GET', P + '/scenes');
if (!sc.d.scenes.length) { await j('POST', P + '/scenes/init', {}); sc = await j('GET', P + '/scenes'); }
// สร้าง 3 scene: 0-4, 4-8, 8-12
if (sc.d.scenes.length === 1) { await j('POST', P + '/scenes/split', { time: 4 }); await j('POST', P + '/scenes/split', { time: 8 }); }
sc = await j('GET', P + '/scenes');
ok('3 scenes prepared', sc.d.scenes.length === 3, sc.t.slice(0, 200));

// ---- video without audio ----
const pidNoAudio = await upload('/tmp/fx/still.mp4', 'noaudio');
let r = await j('POST', `/projects/${pidNoAudio}/transcribe`, { engine: 'api' });
ok('video without audio track -> 409 clear', r.s === 409 && /ไม่มีแทร็กเสียง/.test(r.d.error), r.t);

// ---- local engine: honest failure when model cannot be downloaded ----
let tr = await j('GET', P + '/transcript');
ok('transcript endpoint reports engines', tr.s === 200 && 'available' in tr.d.engines.local && Array.isArray(tr.d.engines.api), tr.t);
if (tr.d.engines.local.available) {
  r = await j('POST', P + '/transcribe', { engine: 'local', localModel: 'tiny', detectSilence: true });
  ok('local transcribe job accepted', r.s === 202, r.t);
  const job = await waitJob(r.d.job.id, 120000);
  ok('local transcribe w/o model access fails with clear message (no fake output)', job.status === 'error' && /โมเดล Whisper|Hugging Face/.test(job.error), JSON.stringify(job).slice(0, 400));
  tr = await j('GET', P + '/transcript');
  ok('failed local run left no fake segments', tr.d.segments.length === 0);
} else ok('local engine reported unavailable', true);
r = await j('POST', P + '/transcribe', { engine: 'local', localModel: 'giant' });
ok('invalid whisper model name rejected', r.s === 400);

// ---- API engine ----
r = await j('POST', P + '/transcribe', { engine: 'api' });
ok('api engine w/o provider -> 409 no_provider', r.s === 409 && r.d.code === 'no_provider', r.t);
const mk = async (o) => (await j('POST', '/providers', o)).d.provider;
const noAudioModel = await mk({ name: 'NoAudio', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', tier: 'free', priority: 5 });
r = await j('POST', P + '/transcribe', { engine: 'api' });
ok('provider without audio model not eligible', r.s === 409 && /โมเดลถอดเสียง/.test(r.d.error), r.t);
await j('PATCH', `/providers/${noAudioModel.id}`, { audioModel: 'whisper-1' });
const paid = await mk({ name: 'PaidASR', kind: 'openai_compat', baseUrl: M + '/paid/v1', apiKey: KEY, model: 'vision-ok', audioModel: 'whisper-1', tier: 'paid', priority: 1 });
await j('PATCH', `/providers/${noAudioModel.id}`, { enabled: false });
r = await j('POST', P + '/transcribe', { engine: 'api' });
ok('paid-only ASR requires approval (409 needs_approval)', r.s === 409 && r.d.code === 'needs_approval' && r.d.needsApproval[0].id === paid.id, r.t);
ok('no paid ASR call made before approval', (await stats()).asrPaid === 0);
await j('PATCH', `/providers/${noAudioModel.id}`, { enabled: true });
await j('PATCH', `/providers/${paid.id}`, { enabled: false });
let pv = await j('POST', P + '/transcribe/preview', { engine: 'api' });
ok('preview shows 1 request & provider', pv.d.requests === 1 && pv.d.provider.name === 'NoAudio', pv.t);

r = await j('POST', P + '/transcribe', { engine: 'api', language: 'en' });
ok('api transcribe accepted', r.s === 202, r.t);
let job = await waitJob(r.d.job.id);
ok('api transcribe done', job.status === 'done', JSON.stringify(job).slice(0, 300));
ok('result: 2 speech kept, 1 low-confidence dropped', job.result?.speechSegments === 2 && job.result?.droppedLowConfidence === 1, JSON.stringify(job.result));
ok('exactly 1 free ASR call, 0 paid', (await stats()).asr === 1 && (await stats()).asrPaid === 0, JSON.stringify(await stats()));
tr = await j('GET', P + '/transcript');
const segs = tr.d.segments;
const speech = segs.filter((s) => s.kind === 'speech'), sil = segs.filter((s) => s.kind === 'silence'), snd = segs.filter((s) => s.kind === 'sound');
ok('speech segments with timestamps', speech.length === 2 && speech[0].text === 'hello from mock' && Math.abs(speech[0].start - 0.5) < 0.01, JSON.stringify(speech));
ok('ghost text in silence NOT in transcript', !segs.some((s) => /ghost/.test(s.text)));
ok('silencedetect found the real silent gap ~4-8s', sil.length === 1 && Math.abs(sil[0].start - 4) < 0.3 && Math.abs(sil[0].end - 8) < 0.3, JSON.stringify(sil));
ok('non-speech sound segments detected (tone), not labelled as music', snd.length >= 1 && snd.every((s) => s.text === '' && s.source === 'detected'), JSON.stringify(snd));
ok('analysis metadata saved', tr.d.analysis?.engine === 'api' && tr.d.analysis.model === 'whisper-1' && tr.d.analysis.language === 'english', JSON.stringify(tr.d.analysis));
const us = await j('GET', '/ai/usage');
ok('usage recorded as transcribe', us.d.history.some((h) => h.purpose === 'transcribe' && h.ok), us.t.slice(0, 200));

// ---- editing ----
const sid = speech[0].id;
r = await j('PATCH', `${P}/transcript/${sid}`, { text: 'สวัสดีครับ', speaker: 'A' });
ok('edit segment text/speaker', r.s === 200 && r.d.segment.text === 'สวัสดีครับ' && r.d.segment.edited === true, r.t);
r = await j('PATCH', `${P}/transcript/${sid}`, { start: 5, end: 3 });
ok('invalid time rejected', r.s === 400, r.t);
r = await j('PATCH', `${P}/transcript/${sid}`, { end: 999 });
ok('beyond-duration rejected', r.s === 400, r.t);
r = await j('POST', P + '/transcript', { start: 8.5, end: 11, kind: 'music', text: '' });
ok('add manual music label', r.s === 201 && r.d.segment.source === 'manual', r.t);
r = await j('POST', P + '/transcript', { start: 1, end: 2, kind: 'nonsense' });
ok('invalid kind rejected', r.s === 400);

// ---- apply to scenes ----
r = await j('POST', P + '/transcript/apply-scenes', {});
ok('apply to scenes updates 3', r.s === 200 && r.d.updated === 3, r.t);
sc = (await j('GET', P + '/scenes')).d.scenes;
ok('scene1 dialogue has edited text with speaker', sc[0].data.dialogue.includes('A: สวัสดีครับ') && sc[0].data.dialogue.includes('second line'), sc[0].data.dialogue);
ok('scene2 (silent) has no dialogue and says silence', sc[1].data.dialogue === '' && /ช่วงเงียบ/.test(sc[1].data.audio), JSON.stringify(sc[1].data));
ok('scene3 audio mentions user-marked music, not invented', /ดนตรี .* \(ผู้ใช้ระบุ\)/.test(sc[2].data.audio), sc[2].data.audio);
// user edit protection
await j('PATCH', `${P}/scenes/${sc[0].id}`, { data: { dialogue: 'ผู้ใช้เขียนเอง' } });
await j('PATCH', `${P}/transcript/${sid}`, { text: 'เปลี่ยนอีกครั้ง' });
r = await j('POST', P + '/transcript/apply-scenes', {});
sc = (await j('GET', P + '/scenes')).d.scenes;
ok('user-edited dialogue not overwritten on re-apply', sc[0].data.dialogue === 'ผู้ใช้เขียนเอง', sc[0].data.dialogue);
ok('untouched auto field refreshed on re-apply', /ช่วงเงียบ/.test(sc[1].data.audio));

// ---- re-run keeps manual/edited ----
r = await j('POST', P + '/transcribe', { engine: 'api', language: 'en' }); job = await waitJob(r.d.job.id);
tr = await j('GET', P + '/transcript');
ok('rerun keeps manual segment and edited segment', tr.d.segments.some((s) => s.kind === 'music' && s.source === 'manual') && tr.d.segments.some((s) => s.text === 'เปลี่ยนอีกครั้ง'), JSON.stringify(tr.d.segments.map((s) => [s.kind, s.text])));
ok('rerun did not duplicate auto silence', tr.d.segments.filter((s) => s.kind === 'silence').length === 1);

// ---- 429 handling: partial/clear error ----
await j('PATCH', `/providers/${noAudioModel.id}`, { audioModel: 'limited-asr' });
r = await j('POST', P + '/transcribe', { engine: 'api' }); job = await waitJob(r.d.job.id);
ok('429 from ASR -> clear error, existing transcript untouched', job.status === 'error' && /429|rate limit/i.test(job.error), JSON.stringify(job).slice(0, 300));
tr = await j('GET', P + '/transcript');
ok('transcript preserved after failed run', tr.d.segments.some((s) => s.kind === 'speech'));
ok('api key not in transcript/provider responses', !(await j('GET', '/providers')).t.includes(KEY));

// ---- paid approval ----
await j('PATCH', `/providers/${noAudioModel.id}`, { enabled: false, audioModel: 'whisper-1' }); await j('PATCH', `/providers/${paid.id}`, { enabled: true });
r = await j('POST', P + '/transcribe', { engine: 'api', approvedProviders: [paid.id] });
job = await waitJob(r.d.job.id);
ok('approved paid ASR is used', job.status === 'done' && (await stats()).asrPaid === 1, JSON.stringify(job).slice(0, 200) + JSON.stringify(await stats()));

// ---- reference images (crop from original frame) ----
const ch = (await j('POST', P + '/characters', { name: 'ทดสอบ' })).d.entity;
r = await j('POST', `${P}/characters/${ch.id}/reference`, { frameIdx: 3, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } });
ok('reference from frame crop saved, marked as video-frame source', r.s === 200 && r.d.entity.data.reference.source === 'video-frame' && r.d.entity.data.reference.frameIdx === 3, r.t);
let img = await fetch(`${B}${P}/characters/${ch.id}/reference`);
const buf = Buffer.from(await img.arrayBuffer());
ok('reference image served as JPEG', img.status === 200 && img.headers.get('content-type') === 'image/jpeg' && buf[0] === 0xff && buf[1] === 0xd8);
r = await j('POST', `${P}/characters/${ch.id}/reference`, { frameIdx: 9999 });
ok('reference from missing frame -> 404', r.s === 404, r.t);
r = await j('POST', `${P}/characters/${ch.id}/reference`, { frameIdx: 2, crop: { x: 0, y: 0, w: 5, h: 1 } });
ok('invalid crop rejected', r.s === 400);
r = await j('POST', `${P}/objects/${ch.id}/reference`, { frameIdx: 2 });
ok('character id via objects route -> 404', r.s === 404);
const ch2 = (await j('POST', P + '/characters', { name: 'อีกคน' })).d.entity;
r = await j('POST', `${P}/characters/${ch2.id}/merge`, { into: ch.id });
img = await fetch(`${B}${P}/characters/${ch.id}/reference`);
ok('merge keeps target reference', img.status === 200);
r = await j('DELETE', `${P}/characters/${ch.id}/reference`);
img = await fetch(`${B}${P}/characters/${ch.id}/reference`);
ok('reference deleted', r.s === 204 && img.status === 404);

// ---- delete + cleanup ----
r = await j('DELETE', `${P}/transcript/${sid}`);
ok('delete segment', r.s === 204);
r = await j('DELETE', `${P}/video`);
tr = await j('GET', P + '/transcript');
ok('removing video clears transcript', (r.s === 204 || r.s === 200) && tr.d.segments.length === 0 && tr.d.analysis === null, r.t + tr.t.slice(0, 100));
console.log(`\n${pass}/${pass + fail} PASS`); process.exit(fail ? 1 : 0);
