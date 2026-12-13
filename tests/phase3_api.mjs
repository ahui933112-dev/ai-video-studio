// ทดสอบ Phase 3 ผ่าน HTTP API จริง + mock AI server (ต้องรัน server ที่ :8787 และ mock ที่ :9911 ก่อน)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const B = 'http://localhost:8787/api', M = 'http://localhost:9911';
const KEY = 'test-key-1234567890';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); };
const j = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {} return { s: r.status, d, t }; };
const stats = async () => (await fetch(M + '/_stats')).json();
const reset = () => fetch(M + '/_reset');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitJob(id, ms = 60000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const { d } = await j('GET', '/jobs/' + id); if (['done', 'error', 'cancelled'].includes(d.job.status)) return d.job; await sleep(300); } throw new Error('job timeout'); }
const mkProv = async (o) => (await j('POST', '/providers', o)).d.provider;

// ---- fixture ----
if (!fs.existsSync('/tmp/fx/scenes3.mp4')) throw new Error('need /tmp/fx/scenes3.mp4');
const proj = (await j('POST', '/projects', { name: 'p3 test' })).d.project;
const form = new FormData(); form.append('video', new Blob([fs.readFileSync('/tmp/fx/scenes3.mp4')], { type: 'video/mp4' }), 'scenes3.mp4');
await fetch(`${B}/projects/${proj.id}/video`, { method: 'POST', body: form });
const P = `/projects/${proj.id}`;
let jb = (await j('POST', P + '/extract', { mode: 'interval', interval: 1 })).d.job; await waitJob(jb.id);
jb = (await j('POST', P + '/detect-scenes', { method: 'ffmpeg' })).d.job; await waitJob(jb.id);

// ---- no provider yet ----
let r = await j('POST', P + '/analyze-frames', { all: true });
ok('no provider -> 409 clear message', r.s === 409 && r.d.code === 'no_provider', r.t);

// ---- providers ----
const free = await mkProv({ name: 'Mock Free', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', tier: 'free', priority: 10 });
const ollama = await mkProv({ name: 'Mock Ollama', kind: 'ollama', baseUrl: M + '/ollama', model: 'llava', tier: 'local', priority: 20 });
const gem = await mkProv({ name: 'Mock Gemini', kind: 'gemini', baseUrl: M + '/gemini/v1beta', apiKey: KEY, model: 'gemini-mock', tier: 'free', priority: 30, enabled: false });
const paid = await mkProv({ name: 'Mock Paid', kind: 'openai_compat', baseUrl: M + '/paid/v1', apiKey: KEY, model: 'vision-ok', tier: 'paid', priority: 5, enabled: true });
const list = await j('GET', '/providers');
ok('api key never returned', !list.t.includes(KEY) && !list.t.includes('1234567890') && list.d.providers.find((p) => p.id === free.id).hasKey === true && list.d.providers[0].keyLast4 !== undefined);
const dbText = execSync('strings /tmp/sd3/studio.db* 2>/dev/null | grep -c "test-key-1234567890" || true').toString().trim();
ok('api key encrypted at rest in DB file', dbText === '0', dbText);
ok('ssrf: metadata url rejected', (await j('POST', '/providers', { name: 'x', kind: 'ollama', baseUrl: 'http://169.254.169.254', model: 'm', tier: 'local' })).s === 400);

let t = await j('POST', `/providers/${free.id}/test`, {});
ok('test openai provider ok (no quota used)', t.d.test.ok && t.d.test.modelFound === true && !t.d.test.usedQuota, t.t);
t = await j('POST', `/providers/${ollama.id}/test`, {});
ok('test ollama ok', t.d.test.ok, t.t);
await j('PATCH', `/providers/${gem.id}`, { enabled: true });
t = await j('POST', `/providers/${gem.id}/test`, {});
ok('test gemini ok (model list)', t.d.test.ok, t.t);
const bad = await mkProv({ name: 'Wrong key', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: 'sk-WRONGKEY-abcdef123456', model: 'vision-ok', tier: 'free', priority: 99, enabled: false });
t = await j('POST', `/providers/${bad.id}/test`, {});
ok('wrong key -> fail and key redacted from message', !t.d.test.ok && !t.t.includes('WRONGKEY'), t.t);
const missing = await mkProv({ name: 'Missing model', kind: 'ollama', baseUrl: M + '/ollama', model: 'nonexistent', tier: 'local', priority: 98, enabled: false });
t = await j('POST', `/providers/${missing.id}/test`, {});
ok('missing ollama model reported', !t.d.test.ok && t.d.test.modelFound === false, t.t);
const dead = await mkProv({ name: 'Dead', kind: 'ollama', baseUrl: 'http://127.0.0.1:9', model: 'x', tier: 'local', priority: 97, enabled: false });
t = await j('POST', `/providers/${dead.id}/test`, {});
ok('unreachable ollama -> helpful message', !t.d.test.ok && t.d.test.message.includes('Ollama'), t.t);
await j('PATCH', `/providers/${gem.id}`, { enabled: false });

// ---- paid gating ----
await reset();
r = await j('POST', P + '/analyze-frames', { all: true, providerId: paid.id, economy: false });
ok('paid provider selected without approval -> 409 needs_approval', r.s === 409 && r.d.code === 'needs_approval', r.t);
r = await j('POST', P + '/analyze-frames', { all: true, economy: false });
ok('default run ignores paid provider (priority 5 but unapproved)', r.s === 202, r.t);
let job = await waitJob(r.d.job.id);
let st = await stats();
ok('frames analyzed with free provider only, paid never called', job.status === 'done' && job.result.analyzed === 9 && st.paid === 0 && st.free === 9, JSON.stringify([job.result, st]));
let fa = (await j('GET', P + '/frame-analysis/3')).d.analysis;
ok('frame analysis stored with basis labels; camera movement forced unknown', fa.fields.mainSubject.basis === 'observed' && fa.fields.cameraMovement.basis === 'unknown' && fa.fields.cameraMovement.text === '' && fa.provider === 'Mock Free', JSON.stringify(fa.fields.cameraMovement));

// ---- cache / duplicate prevention ----
await reset();
r = await j('POST', P + '/analyze-frames/preview', { all: true, economy: false, force: true });
ok('preview: shows counts & cache hits before running', r.d.selected === 9 && r.d.cachedResponses === 9 && r.d.maxApiCalls === 0, r.t);
r = await j('POST', P + '/analyze-frames', { all: true, force: true, economy: false });
job = await waitJob(r.d.job.id); st = await stats();
ok('re-run forced -> served from cache, 0 API calls', job.result.cached === 9 && st.free === 0 && st.ollama === 0, JSON.stringify([job.result, st]));
r = await j('POST', P + '/analyze-frames', { all: true, economy: false });
job = await waitJob(r.d.job.id);
ok('already analyzed frames skipped', job.result.skipped === 9 && job.result.analyzed === 0, JSON.stringify(job.result));
const usage = (await j('GET', '/ai/usage')).d;
ok('usage history records calls and cache hits', usage.history.some((h) => h.cached) && usage.history.some((h) => !h.cached && h.ok) && usage.summary.find((s) => s.name === 'Mock Free').totalCalls >= 9, JSON.stringify(usage.summary));

// ---- economy mode (near-identical frames) ----
// สร้างโปรเจกต์ใหม่ที่เฟรมเกือบเหมือนกันทั้งหมด (สีเดียวนิ่ง) เพื่อพิสูจน์ว่าประหยัดจริง
execSync('ffmpeg -v error -y -f lavfi -i color=c=blue:s=320x240:r=10:d=6 -c:v libx264 -pix_fmt yuv420p /tmp/fx/still.mp4');
const p2 = (await j('POST', '/projects', { name: 'still' })).d.project;
const f2 = new FormData(); f2.append('video', new Blob([fs.readFileSync('/tmp/fx/still.mp4')], { type: 'video/mp4' }), 'still.mp4');
await fetch(`${B}/projects/${p2.id}/video`, { method: 'POST', body: f2 });
jb = (await j('POST', `/projects/${p2.id}/extract`, { mode: 'interval', interval: 1 })).d.job; await waitJob(jb.id);
await reset();
r = await j('POST', `/projects/${p2.id}/analyze-frames`, { all: true, economy: true });
job = await waitJob(r.d.job.id); st = await stats();
ok('economy: identical frames reuse previous result (1 call for 6 frames)', job.result.analyzed === 1 && job.result.reused === 5 && st.free === 1, JSON.stringify([job.result, st]));

// ---- request cap & quota ----
await reset();
r = await j('POST', P + '/analyze-frames', { all: true, force: true, economy: false, quality: 'low', maxRequests: 2 });
job = await waitJob(r.d.job.id); st = await stats();
ok('max requests per run stops job gracefully', job.status === 'done' && job.result.stoppedByLimit && st.free === 2, JSON.stringify([job.result, st]));
const used0 = (await j('GET', '/providers')).d.providers.find((p) => p.id === free.id).quota.usedDay;
await j('PATCH', `/providers/${free.id}`, { dailyLimit: used0 + 3 }); await j('PATCH', `/providers/${ollama.id}`, { enabled: false });
await reset();
r = await j('POST', P + '/analyze-frames', { all: true, force: true, economy: false, quality: 'high', language: 'th' });
job = await waitJob(r.d.job.id); st = await stats();
const prov = (await j('GET', '/providers')).d.providers.find((p) => p.id === free.id);
ok('daily limit reached -> job stops, no calls beyond limit', job.result.stoppedByLimit && prov.quota.usedDay === used0 + 3 && st.free === 3 && prov.quota.reached, JSON.stringify([job.result, prov.quota]));
r = await j('POST', P + '/analyze-frames', { all: true, force: true, quality: 'high', language: 'th' });
ok('start blocked when no provider has quota left', r.s === 409, r.t);
await j('PATCH', `/providers/${free.id}`, { dailyLimit: null }); await j('PATCH', `/providers/${ollama.id}`, { enabled: true });

// ---- fallback on 429 ----
await j('PATCH', `/providers/${free.id}`, { model: 'limited-model' }); await reset();
r = await j('POST', P + '/analyze-frames', { frameIdxs: [1, 2], force: true, economy: false, quality: 'standard', language: 'th' });
job = await waitJob(r.d.job.id); st = await stats();
ok('429 on first provider -> falls back to Ollama', job.result.analyzed === 2 && st.ollama === 2 && st.free <= 1, JSON.stringify([job.result, st]));
// provider ใหม่ (หลีกเลี่ยง cooldown ของ provider เดิมที่เพิ่งโดน 429) และปิดตัวอื่นชั่วคราว
await j('PATCH', `/providers/${free.id}`, { enabled: false }); await j('PATCH', `/providers/${ollama.id}`, { enabled: false });
const badp = await mkProv({ name: 'Bad JSON', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'bad-json', tier: 'free', priority: 1 });
await reset();
r = await j('POST', P + '/analyze-frames', { frameIdxs: [4], force: true, economy: false, quality: 'standard', language: 'th' });
job = await waitJob(r.d.job.id); st = await stats();
ok('non-JSON answer: retry once then counted as failed (job still done)', job.status === 'done' && job.result.failed === 1 && job.result.lastError && st.free === 2, JSON.stringify([job.result, st]));
await j('PATCH', `/providers/${badp.id}`, { model: 'fenced' }); await reset();
r = await j('POST', P + '/analyze-frames', { frameIdxs: [5], force: true, economy: false, quality: 'standard', language: 'th' });
job = await waitJob(r.d.job.id);
ok('fenced ```json answer parsed', job.result.analyzed === 1, JSON.stringify(job.result));
await j('DELETE', `/providers/${badp.id}`);
await j('PATCH', `/providers/${free.id}`, { enabled: true, model: 'vision-ok' }); await j('PATCH', `/providers/${ollama.id}`, { enabled: true });

// ---- paid approval path ----
await reset();
r = await j('POST', P + '/analyze-frames', { frameIdxs: [7], force: true, economy: false, quality: 'low', language: 'en', providerId: paid.id, approvedProviders: [paid.id] });
job = await waitJob(r.d.job.id); st = await stats();
ok('approved paid provider is used', r.s === 202 && st.paid === 1, JSON.stringify([r.t, st]));

// ---- scene analysis + continuity ----
await reset();
r = await j('POST', P + '/analyze-scenes/preview', {});
ok('scene preview shows scene/image counts', r.d.scenes === 3 && r.d.images > 0, r.t);
r = await j('POST', P + '/analyze-scenes', { framesPerScene: 2 });
job = await waitJob(r.d.job.id);
ok('scene analysis done for 3 scenes', job.status === 'done' && job.result.analyzed + job.result.cached === 3, JSON.stringify(job.result));
let scenes = (await j('GET', P + '/scenes')).d.scenes;
ok('scene fields filled with provenance', scenes.every((s) => s.data.description?.startsWith('scene with 2 frame') && s.data.ai.fields.cameraMovement.basis === 'inferred' && s.data.ai.provider));
const chars = (await j('GET', P + '/characters')).d.entities;
ok('same character across 3 scenes is ONE character (no duplicates)', chars.length === 1 && chars[0].appearances.length === 3 && chars[0].ref === 'C1', JSON.stringify(chars.map((c) => [c.ref, c.appearances.length])));
const objs = (await j('GET', P + '/objects')).d.entities;
ok('object tracked across scenes', objs.length === 1 && objs[0].appearances.length === 3);
ok('scene characters field references library', scenes[1].data.characters.startsWith('C1 '), scenes[1].data.characters);

// user edit protection
await j('PATCH', `${P}/scenes/${scenes[0].id}`, { data: { description: 'คำอธิบายที่ผู้ใช้แก้เอง' } });
await j('PATCH', `${P}/characters/${chars[0].id}`, { name: 'สมชาย', data: { clothing: 'เสื้อแดงที่ผู้ใช้แก้' } });
r = await j('POST', P + '/analyze-scenes', { framesPerScene: 3 }); job = await waitJob(r.d.job.id);
scenes = (await j('GET', P + '/scenes')).d.scenes;
ok('re-analysis keeps user-edited scene text', scenes[0].data.description === 'คำอธิบายที่ผู้ใช้แก้เอง' && scenes[1].data.description.includes('3 frame'), scenes[0].data.description);
ok('AI text still stored in provenance', scenes[0].data.ai.fields.description.text.includes('3 frame'));
const c2 = (await j('GET', P + '/characters')).d.entities;
ok('re-analysis keeps user-edited character & still 1 character', c2.length === 1 && c2[0].name === 'สมชาย' && c2[0].data.clothing === 'เสื้อแดงที่ผู้ใช้แก้' && c2[0].appearances.length === 3, JSON.stringify(c2[0].data));
r = await j('POST', P + '/analyze-scenes', { framesPerScene: 3, overwriteEdited: true }); job = await waitJob(r.d.job.id);
scenes = (await j('GET', P + '/scenes')).d.scenes;
ok('overwriteEdited replaces user text', scenes[0].data.description.includes('3 frame'));

// manual merge of duplicate characters
const mc = (await j('POST', P + '/characters', { name: 'ซ้ำ', data: { face: 'x' } })).d.entity;
const mr = await j('POST', `${P}/characters/${mc.id}/merge`, { into: c2[0].id });
ok('merge entities works', mr.s === 200 && (await j('GET', P + '/characters')).d.entities.length === 1);

// ---- settings ----
r = await j('PUT', '/ai/settings', { economyMode: false, maxFramesPerRun: 5 });
ok('settings saved', r.d.settings.economyMode === false && r.d.settings.maxFramesPerRun === 5);
r = await j('POST', P + '/analyze-frames', { all: true });
ok('frames over max per run rejected with guidance', r.s === 400 && r.d.error.includes('เกินขีดจำกัด'), r.t);
await j('PUT', '/ai/settings', { maxFramesPerRun: 100 });

// ---- cancel ----
await j('PATCH', `/providers/${free.id}`, { model: 'vision-ok' });
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
