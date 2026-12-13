// ทดสอบ Export Center + Timeline + การเผยแพร่การแก้ไขข้ามข้อมูล ผ่าน HTTP API จริง (ต้องรัน server :8787 และ mock-ai :9911)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const B = 'http://localhost:8787/api', M = 'http://localhost:9911', KEY = 'test-key-1234567890';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); };
const j = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {} return { s: r.status, d, t, h: r.headers }; };
const raw = async (p) => { const r = await fetch(B + p); return { s: r.status, h: r.headers, b: Buffer.from(await r.arrayBuffer()) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitJob(id, ms = 90000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const { d } = await j('GET', '/jobs/' + id); if (['done', 'error', 'cancelled'].includes(d.job.status)) return d.job; await sleep(300); } throw new Error('job timeout'); }
const up = async (path, file, name = 'v.mp4') => { const f = new FormData(); f.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), name); const r = await fetch(B + path, { method: 'POST', body: f }); return r.status; };
const unzipList = (buf) => { fs.writeFileSync('/tmp/_t.zip', buf); return JSON.parse(execFileSync('python3', ['-I', '-c', 'import zipfile,json;z=zipfile.ZipFile("/tmp/_t.zip");print(json.dumps({n.filename:len(z.read(n)) for n in z.infolist()}))']).toString()); };
const unzipRead = (buf, name) => { fs.writeFileSync('/tmp/_t.zip', buf); return execFileSync('python3', ['-I', '-c', `import zipfile,sys;sys.stdout.buffer.write(zipfile.ZipFile("/tmp/_t.zip").read(${JSON.stringify(name)}))`], { maxBuffer: 1 << 26 }); };

await fetch(M + '/_reset');
const NAME = 'โปรเจกต์ ทดสอบ ส่งออก';
const pid = (await j('POST', '/projects', { name: NAME })).d.project.id; const P = `/projects/${pid}`;
let r = await j('GET', P + '/export/manifest');
ok('manifest before video: nothing available, reasons given', r.s === 200 && r.d.items.every((i) => i.available === false && i.reason), r.t.slice(0, 200));
r = await j('GET', P + '/export/file?item=storyboard&format=txt');
ok('export storyboard with no scenes -> 409', r.s === 409);
r = await j('GET', P + '/export/zip');
ok('zip with nothing to export -> 409 (no empty zip)', r.s === 409, r.t);
await up(P + '/video', '/tmp/fx/audio3.mp4');
let jb = (await j('POST', P + '/extract', { mode: 'interval', interval: 1 })).d.job; await waitJob(jb.id);
await j('POST', P + '/scenes/init', {}); await j('POST', P + '/scenes/split', { time: 4 }); await j('POST', P + '/scenes/split', { time: 8 });
const free = (await j('POST', '/providers', { name: 'Free', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', audioModel: 'whisper-1', tier: 'free', priority: 10 })).d.provider;
await waitJob((await j('POST', P + '/analyze-scenes', { framesPerScene: 2 })).d.job.id);
await waitJob((await j('POST', P + '/transcribe', { engine: 'api', language: 'en' })).d.job.id);
await j('POST', P + '/transcript/apply-scenes', {});
const chars = (await j('GET', P + '/characters')).d.entities; const c1 = chars[0];
// ภาพอ้างอิงจริงจากเฟรม
const frames = (await j('GET', P + '/frames?limit=5')).d.frames;
r = await j('POST', `${P}/characters/${c1.id}/reference`, { frameIdx: frames[1].idx, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } });
ok('prerequisite: reference image saved', r.s === 200 || r.s === 201, r.t);
await j('POST', P + '/prompts/generate', { platform: 'generic' }); await j('POST', P + '/prompts/generate', { platform: 'veo' });

// ---- manifest ----
r = await j('GET', P + '/export/manifest');
const av = Object.fromEntries(r.d.items.map((i) => [i.id, i.available]));
ok('manifest: data items available, checker not yet', av.storyboard && av.prompts && av.characters && av.transcript && av.report && av.checker === false, JSON.stringify(av));
ok('manifest lists prompt platforms that exist', JSON.stringify(r.d.items.find((i) => i.id === 'prompts').platforms.sort()) === '["generic","veo"]');
ok('objects not available if none detected (honest)', av.objects === (((await j('GET', P + '/objects')).d.entities.length) > 0));

// ---- storyboard ----
await j('PATCH', `${P}/scenes/${(await j('GET', P + '/scenes')).d.scenes[1].id}`, { data: { description: '=HYPERLINK("http://evil","x")' } });
let f = await raw(`${P}/export/file?item=storyboard&format=csv`);
let csvT = f.b.toString('utf8');
ok('csv has UTF-8 BOM, header, 3 data rows', csvT.charCodeAt(0) === 0xfeff && csvT.trim().split('\r\n').length === 4, csvT.slice(0, 120));
ok('csv formula injection neutralised', /'=HYPERLINK/.test(csvT) && !/,=HYPERLINK/.test(csvT) && !/(^|,)"?=HYPERLINK/m.test(csvT.replace(/'=HYPERLINK/g, '')));
ok('download filename supports Thai (RFC5987) and is attachment', /filename\*=UTF-8''/.test(f.h.get('content-disposition')) && decodeURIComponent(f.h.get('content-disposition').split("UTF-8''")[1]).includes('ส่งออก') && f.h.get('content-type').startsWith('text/csv'));
r = await j('GET', P + '/export/file?item=storyboard&format=json');
ok('storyboard json: 3 scenes, basis map, honesty note', r.d.scenes.length === 3 && r.d.scenes[0].aiBasis && /observed/.test(r.d.note) && r.d.scenes[0].aiProvider === 'Free');
r = await j('GET', P + '/export/file?item=storyboard&format=txt&inline=1');
ok('inline=1 has no Content-Disposition (for Copy All)', !r.h.get('content-disposition') && /Scene 1 \[/.test(r.t) && /Scene 3 \[/.test(r.t));
ok('bad format -> 400', (await j('GET', P + '/export/file?item=storyboard&format=exe')).s === 400);
ok('bad item -> 400', (await j('GET', P + '/export/file?item=../../etc/passwd&format=txt')).s === 400);

// ---- prompts ----
r = await j('GET', P + '/export/file?item=prompts&format=txt&platform=veo&inline=1');
ok('prompts veo txt: all 3 scenes', (r.t.match(/=== Scene/g) ?? []).length === 3);
r = await j('GET', P + '/export/file?item=prompts&format=json&platform=veo');
ok('prompts json carries "not sent to any platform" note', /ไม่ได้ส่งไปยังแพลตฟอร์มใด/.test(r.d.note) && r.d.scenes.length === 3);
ok('prompts for platform without outputs -> 409', (await j('GET', P + '/export/file?item=prompts&format=txt&platform=runway')).s === 409);
ok('prompts unknown platform -> 400', (await j('GET', P + '/export/file?item=prompts&format=txt&platform=sora')).s === 400);
const g = (await j('GET', P + '/prompts?platform=generic')).d;
const own = 'ข้อความที่ฉันแก้เอง "quoted", comma';
await j('PATCH', `${P}/prompts/${g.scenes[0].sceneId}/generic`, { prompt: own });
csvT = (await raw(`${P}/export/file?item=prompts&format=csv&platform=generic`)).b.toString('utf8');
ok('prompt csv escapes quotes/commas and reflects user edit', csvT.includes('"ข้อความที่ฉันแก้เอง ""quoted"", comma"') && /yes\r\n/.test(csvT));

// ---- characters / transcript / report ----
r = await j('GET', P + '/export/file?item=characters&format=json');
const ci = r.d.items.find((x) => x.ref === 'C1');
ok('character json: C1 with scenes, reference image path and real-frame source', ci && ci.scenes.length >= 1 && ci.referenceImage === 'reference_images/C1.jpg' && ci.referenceSource.source === 'video-frame' && /ไม่ใช่ภาพที่ AI สร้าง/.test(r.d.note));
r = await j('GET', P + '/export/file?item=transcript&format=srt&inline=1');
ok('srt: numbered cues with HH:MM:SS,mmm and speech only', /^1\n00:00:0\d,\d{3} --> 00:00:0\d,\d{3}\nhello from mock/.test(r.t) && !/ghost/.test(r.t), r.t.slice(0, 160));
r = await j('GET', P + '/export/file?item=transcript&format=txt&inline=1');
ok('transcript txt includes silence and unclassified sound, labelled', /ช่วงเงียบ/.test(r.t) && /เสียงที่ยังไม่จัดประเภท/.test(r.t) && !/ghost/.test(r.t));
r = await j('GET', P + '/export/file?item=report&format=md&inline=1');
ok('report md: video info, scenes, basis labels, limitations, no-integration note', /ความยาว: 12\.00/.test(r.t) && /### Scene 3/.test(r.t) && /สังเกตจากภาพ/.test(r.t) && /ไม่ได้เชื่อมต่อหรือสั่งงาน Veo/.test(r.t) && /Free: \d+ คำขอ/.test(r.t), r.t.slice(0, 1500));
ok('report has no key/paths', !r.t.includes(KEY) && !/\/tmp\/|\/home\//.test(r.t));

// ---- zip ----
let z = await raw(`${P}/export/zip`);
ok('zip responds as attachment application/zip', z.s === 200 && z.h.get('content-type') === 'application/zip' && /attachment/.test(z.h.get('content-disposition')), z.s);
let names = unzipList(z.b);
const want = ['README.txt', 'manifest.json', 'storyboard/storyboard.txt', 'storyboard/storyboard.csv', 'prompts/prompts-generic.txt', 'prompts/prompts-veo.json', 'characters/characters.json', 'characters/reference_images/C1.jpg', 'transcript/transcript.srt', 'reports/analysis-report.md'];
ok('zip contains expected files', want.every((n) => n in names), JSON.stringify(Object.keys(names)));
const jpg = unzipRead(z.b, 'characters/reference_images/C1.jpg');
ok('zip reference image is a real JPEG', jpg[0] === 0xff && jpg[1] === 0xd8 && jpg.length > 500);
const man = JSON.parse(unzipRead(z.b, 'manifest.json').toString());
ok('manifest.json lists skipped items with reasons (checker)', man.skipped.some((s) => s.item === 'checker' && s.reason));
const readme = unzipRead(z.b, 'README.txt').toString();
ok('README states reference images are real and no API keys inside', /ไม่ใช่ภาพที่ AI สร้าง/.test(readme) && /ไม่มี API key/.test(readme));
let all = ''; for (const n of Object.keys(names)) if (!n.endsWith('.jpg')) all += unzipRead(z.b, n).toString('utf8');
ok('no API key / provider secrets anywhere in the ZIP', !all.includes(KEY) && !/apiKey|api_key|keyLast4|enc_key/i.test(all));
z = await raw(`${P}/export/zip?items=storyboard,transcript`);
names = unzipList(z.b);
ok('zip item selection respected', 'storyboard/storyboard.txt' in names && !('prompts/prompts-generic.txt' in names) && 'transcript/transcript.txt' in names);
ok('zip bad item -> 400', (await j('GET', P + '/export/zip?items=storyboard,../x')).s === 400);
z = await raw(`${P}/export/zip?items=storyboard&video=1`);
ok('zip can include original video (opt-in)', Object.keys(unzipList(z.b)).some((n) => n.startsWith('original_video/') && n.endsWith('.mp4')));
z = await raw(`${P}/export/zip?items=storyboard`);
ok('video NOT included by default', !Object.keys(unzipList(z.b)).some((n) => n.startsWith('original_video/')));

// ---- checker export after a check ----
const rec = JSON.parse(await (await fetch(B + P + '/recreations', { method: 'POST', body: (() => { const fd = new FormData(); fd.append('video', new Blob([fs.readFileSync('/tmp/fx/rec_dark.mp4')], { type: 'video/mp4' }), 'dark.mp4'); return fd; })() })).text()).recreation;
await waitJob((await j('POST', P + '/checks', { recreationId: rec.id })).d.job.id);
r = await j('GET', P + '/export/file?item=checker&format=md&inline=1');
ok('check report: methodology, limitations, suggestions, not-evaluated', /## วิธีคำนวณ/.test(r.t) && /ไม่ใช่การประเมินความเหมือนแบบมนุษย์/.test(r.t) && /## ไม่ได้ประเมิน/.test(r.t) && /Scene 1/.test(r.t));

// ---- timeline ----
let tl = (await j('GET', P + '/timeline')).d;
ok('timeline: duration, frames, 3 scenes, characters, transcript, all real', tl.duration > 11 && tl.frames.total >= 12 && tl.scenes.length === 3 && tl.characters.length >= 1 && tl.transcript.length >= 3, JSON.stringify(Object.keys(tl)));
ok('timeline: scene prompt status carried (edited)', tl.scenes[0].prompt?.edited === true && tl.scenes[0].prompt.stale === false);
ok('timeline: character spans point at scene times', tl.characters[0].spans.every((s) => tl.scenes.some((x) => x.id === s.sceneId && x.start === s.start)));
ok('timeline: reference flag', tl.characters.find((c) => c.ref === 'C1').hasReference === true);
// แก้ไขแล้วข้อมูลที่เกี่ยวข้องต้องสอดคล้อง
const sc = (await j('GET', P + '/scenes')).d.scenes;
await j('POST', P + '/scenes/split', { time: 2 });
tl = (await j('GET', P + '/timeline')).d;
ok('split: 4 scenes; shrunk scene prompt marked stale; new scene has no prompt', tl.scenes.length === 4 && tl.scenes[0].prompt?.stale === true && tl.scenes[1].prompt === null, JSON.stringify(tl.scenes.map((s) => s.prompt && s.prompt.stale)));
const stalePrompts = (await j('GET', P + '/prompts?platform=generic')).d.scenes;
ok('prompts API exposes stale flag', stalePrompts[0].output.stale === true && stalePrompts[2].output.stale === false);
await j('POST', `${P}/prompts/${stalePrompts[0].sceneId}/generic/rerender`, {});
ok('rerender clears stale', (await j('GET', P + '/prompts?platform=generic')).d.scenes[0].output.stale === false);
// รวม Scene: ตัวละครย้ายมาอยู่ Scene ที่คงอยู่ และข้อมูลของ Scene ที่หายไปถูกล้าง
const before = (await j('GET', P + '/characters')).d.entities[0].appearances.length;
const scs = (await j('GET', P + '/scenes')).d.scenes;
await j('POST', `${P}/scenes/${scs[2].id}/merge-next`, {});
let ch = (await j('GET', P + '/characters')).d.entities[0];
ok('merge: no orphan appearances (all point to existing scenes)', ch.appearances.every((a) => a.sceneIdx !== null && a.sceneIdx !== undefined), JSON.stringify(ch.appearances));
const ids = new Set((await j('GET', P + '/scenes')).d.scenes.map((s) => s.id));
ok('merge: removed scene has no prompt rows left', (await j('GET', P + '/prompts?platform=generic')).d.scenes.every((s) => ids.has(s.sceneId)));
// ลบ Scene
const scs2 = (await j('GET', P + '/scenes')).d.scenes;
r = await j('DELETE', `${P}/scenes/${scs2[1].id}`);
ch = (await j('GET', P + '/characters')).d.entities[0];
ok('delete scene: character appearances in that scene removed, none orphaned', r.s === 200 && ch.appearances.every((a) => a.sceneIdx !== null) && !ch.appearances.some((a) => a.sceneId === scs2[1].id));
// ถอด Transcript แก้ → timeline เห็น
const seg = tl.transcript.find((s) => s.kind === 'speech');
await j('PATCH', `${P}/transcript/${seg.id}`, { text: 'แก้ไขแล้ว' });
ok('transcript edit visible in timeline', (await j('GET', P + '/timeline')).d.transcript.some((s) => s.id === seg.id && s.text === 'แก้ไขแล้ว' && s.edited));
ok('timeline platform param validated (unknown -> default generic)', (await j('GET', P + '/timeline?platform=zzz')).d.platform === 'generic');
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
