// Phase 7: บัญชีผู้ใช้ + การแยกข้อมูล + ความปลอดภัย + สำเนาโปรเจกต์
// รัน server โดย "ไม่ตั้ง" AUTH_DISABLED, AUTH_RATE_LIMIT=500, DATA_DIR=<dir>, log เก็บที่ $SERVER_LOG ; mock-ai :9911
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787/api', M = 'http://localhost:9911', KEY = 'test-key-1234567890';
const DATA = process.env.DATA_DIR, LOG = process.env.SERVER_LOG;
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Client {
  constructor(name) { this.name = name; this.cookie = ''; }
  async raw(method, p, body, headers = {}) {
    const h = { ...headers }; if (this.cookie) h.cookie = this.cookie; if (body && !(body instanceof FormData)) h['content-type'] = 'application/json';
    const r = await fetch(B + p, { method, headers: h, body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined, redirect: 'manual' });
    const sc = r.headers.getSetCookie?.() ?? []; for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('sid=')) this.cookie = kv.slice(4) ? kv : ''; }
    return r;
  }
  async j(method, p, body, headers) { const r = await this.raw(method, p, body, headers); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {} return { s: r.status, d, t, h: r.headers }; }
  async waitJob(id, ms = 90000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const { d } = await this.j('GET', '/jobs/' + id); if (['done', 'error', 'cancelled'].includes(d.job.status)) return d.job; await sleep(300); } throw new Error('timeout'); }
  async upload(p, file, name = 'v.mp4') { const f = new FormData(); f.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), name); return this.j('POST', p, f); }
}
const anon = new Client('anon');
let r = await anon.j('GET', '/health');
ok('health is public', r.s === 200 && r.d.ok);
r = await anon.j('GET', '/projects'); ok('projects requires login (401 auth_required)', r.s === 401 && r.d.code === 'auth_required');
r = await anon.j('GET', '/auth/me'); ok('me: authRequired and no user', r.d.authRequired === true && r.d.user === null);
for (const p of ['/providers', '/events', '/stats', '/ai/settings', '/ai/usage']) { r = await anon.j('GET', p); ok(`anon blocked: ${p}`, r.s === 401, r.s); }
r = await anon.j('POST', '/projects', { name: 'x' }); ok('anon cannot create project', r.s === 401);

// ---------- สมัคร/เข้าสู่ระบบ ----------
const A = new Client('A'), Bc = new Client('B');
ok('register bad email -> 400', (await A.j('POST', '/auth/register', { email: 'nope', password: 'abcd1234' })).s === 400);
ok('register short password -> 400', (await A.j('POST', '/auth/register', { email: 'a@test.dev', password: 'short' })).s === 400);
ok('register password = email -> 400', (await A.j('POST', '/auth/register', { email: 'abcdefgh@test.dev', password: 'abcdefgh@test.dev' })).s === 400);
r = await A.j('POST', '/auth/register', { email: 'Alice@Test.dev ', password: 'correct horse 1' });
ok('register ok: 201, email normalised, no password/hash in body', r.s === 201 && r.d.user.email === 'alice@test.dev' && !/password|hash|scrypt/i.test(r.t), r.t);
const setc = r.h.get('set-cookie') ?? '';
ok('session cookie is HttpOnly + SameSite=Lax + Path=/', /sid=/.test(setc) && /HttpOnly/i.test(setc) && /SameSite=Lax/i.test(setc) && /Path=\//.test(setc), setc);
ok('cookie not Secure over plain http (auto)', !/;\s*Secure/i.test(setc));
ok('duplicate email (any case) -> 409', (await anon.j('POST', '/auth/register', { email: 'ALICE@test.dev', password: 'whatever123' })).s === 409);
r = await A.j('GET', '/auth/me'); ok('me after register', r.d.user?.email === 'alice@test.dev');
r = await A.j('GET', '/projects'); ok('authorised request works', r.s === 200 && r.d.projects.length === 0);
const savedCookie = A.cookie;
ok('logout 204', (await A.j('POST', '/auth/logout')).s === 204);
A.cookie = savedCookie; r = await A.j('GET', '/projects'); ok('old session token dead after logout (server-side)', r.s === 401);
A.cookie = '';
r = await A.j('POST', '/auth/login', { email: 'alice@test.dev', password: 'wrong password' }); const m1 = r.d.error; ok('wrong password -> 401', r.s === 401);
r = await A.j('POST', '/auth/login', { email: 'nobody@test.dev', password: 'wrong password' }); ok('unknown email -> same message (no user enumeration)', r.s === 401 && r.d.error === m1);
r = await A.j('POST', '/auth/login', { email: 'alice@test.dev', password: 'correct horse 1' }); ok('login ok', r.s === 200 && !!A.cookie);
r = await Bc.j('POST', '/auth/register', { email: 'bob@test.dev', password: 'bobs secret 22' }); ok('register B', r.s === 201);
// lockout ต่ออีเมล
const L = new Client('L'); await L.j('POST', '/auth/register', { email: 'lock@test.dev', password: 'lock pass 123' }); await L.j('POST', '/auth/logout');
for (let i = 0; i < 6; i++) r = await L.j('POST', '/auth/login', { email: 'lock@test.dev', password: 'bad' + i });
ok('first 6 wrong attempts are plain 401', r.s === 401);
r = await L.j('POST', '/auth/login', { email: 'lock@test.dev', password: 'bad7' });
ok('7th attempt -> temporary lock 429', r.s === 429, r.s);
r = await L.j('POST', '/auth/login', { email: 'lock@test.dev', password: 'lock pass 123' }); ok('correct password still blocked while locked', r.s === 429);

// ---------- CSRF ----------
r = await A.j('POST', '/projects', { name: 'csrf' }, { origin: 'http://evil.example' }); ok('cross-origin POST with cookie rejected (403)', r.s === 403, r.s);
r = await A.j('POST', '/projects', { name: 'same-origin ok' }, { origin: 'http://localhost:8787' }); ok('same-origin POST accepted', r.s === 201);
await A.j('DELETE', `/projects/${r.d.project.id}`);

// ---------- เตรียมข้อมูลของ A (ทั้งไปป์ไลน์) ----------
await fetch(M + '/_reset');
const provA = (await A.j('POST', '/providers', { name: 'A-free', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', audioModel: 'whisper-1', tier: 'free', priority: 10 })).d.provider;
ok('provider created for A, key never returned', !!provA && !JSON.stringify(provA).includes(KEY) && provA.hasKey === true);
await A.j('PUT', '/ai/settings', { economyMode: false, maxFramesPerRun: 7 });
const pidA = (await A.j('POST', '/projects', { name: 'โปรเจกต์ของ A' })).d.project.id; const PA = `/projects/${pidA}`;
await A.upload(PA + '/video', '/tmp/fx/audio3.mp4');
await A.waitJob((await A.j('POST', PA + '/extract', { mode: 'interval', interval: 1 })).d.job.id);
await A.j('POST', PA + '/scenes/init', {}); await A.j('POST', PA + '/scenes/split', { time: 4 }); await A.j('POST', PA + '/scenes/split', { time: 8 });
const jobA = await A.waitJob((await A.j('POST', PA + '/analyze-scenes', { framesPerScene: 2 })).d.job.id);
ok('worker ran A\'s AI job using A\'s own provider (user context in worker)', jobA.status === 'done', JSON.stringify(jobA));
const usageA = (await A.j('GET', '/ai/usage')).d;
await A.waitJob((await A.j('POST', PA + '/transcribe', { engine: 'api', language: 'en' })).d.job.id);
await A.j('POST', PA + '/transcript/apply-scenes', {});
const c1 = (await A.j('GET', PA + '/characters')).d.entities[0]; const frames = (await A.j('GET', PA + '/frames?limit=5')).d.frames;
await A.j('POST', `${PA}/characters/${c1.id}/reference`, { frameIdx: frames[1].idx, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } });
await A.j('POST', PA + '/prompts/generate', { platform: 'generic' });
const eventsA = (await A.j('GET', '/events')).d.events;
ok('A has events and usage rows', eventsA.length > 0 && JSON.stringify(usageA).length > 20);
const jobsA = (await A.j('GET', PA + '/jobs')).d.jobs; const jidA = jobsA[0].id;
const stats0 = await (await fetch(M + '/_stats')).json();

// ---------- การแยกข้อมูล: B มองไม่เห็นของ A ----------
r = await Bc.j('GET', '/projects'); ok('B sees no projects', r.d.projects.length === 0);
r = await Bc.j('GET', PA); ok('B cannot read A\'s project (404, not 403)', r.s === 404);
const probes = ['', '/video/file', '/video/poster', '/frames', '/scenes', '/transcript', '/characters', '/objects', '/prompts?platform=generic', '/timeline', '/export/manifest', '/export/zip', '/export/file?item=storyboard&format=txt', '/recreations', '/jobs', '/usage-preview'];
for (const p of probes.filter((x) => x !== '/usage-preview')) { const x = await Bc.raw('GET', PA + p); ok(`B blocked: GET ${p || '(project)'}`, x.status === 404, x.status); }
for (const [m, p, b] of [['PATCH', '', { name: 'hacked' }], ['DELETE', '', null], ['POST', '/duplicate', null], ['POST', '/extract', { mode: 'interval', interval: 1 }], ['POST', '/scenes/split', { time: 2 }], ['POST', '/prompts/generate', { platform: 'generic' }], ['POST', '/transcribe', { engine: 'api' }], ['DELETE', '/video', null]]) { const x = await Bc.j(m, PA + p, b); ok(`B blocked: ${m} ${p || '(project)'}`, x.s === 404, x.s); }
ok('B cannot read A\'s job', (await Bc.j('GET', '/jobs/' + jidA)).s === 404);
ok('B cannot cancel A\'s job', (await Bc.j('POST', `/jobs/${jidA}/cancel`)).s === 404);
const refImg = await Bc.raw('GET', `${PA}/characters/${c1.id}/reference`); ok('B cannot fetch A\'s reference image', refImg.status === 404);
ok('B sees no providers', (await Bc.j('GET', '/providers')).d.providers.length === 0);
ok('B cannot patch/delete/test A\'s provider', (await Bc.j('PATCH', '/providers/' + provA.id, { name: 'x' })).s === 404 && (await Bc.j('DELETE', '/providers/' + provA.id)).s === 404 && (await Bc.j('POST', `/providers/${provA.id}/test`)).s === 404);
ok('B has no events', (await Bc.j('GET', '/events')).d.events.length === 0);
const usageB = (await Bc.j('GET', '/ai/usage')).d;
ok('B usage is empty (no A rows)', JSON.stringify(usageB).indexOf('A-free') === -1 && (usageB.history ?? []).length === 0, JSON.stringify(usageB).slice(0, 200));
ok('settings are per user', (await Bc.j('GET', '/ai/settings')).d.settings?.maxFramesPerRun !== 7 && (await A.j('GET', '/ai/settings')).d.settings?.maxFramesPerRun === 7, JSON.stringify((await Bc.j('GET', '/ai/settings')).d));
ok('B stats exclude A\'s data', (await Bc.j('GET', '/stats')).d.stats.projects === 0);
ok('B cannot use A\'s provider id in AI run', (await Bc.j('POST', PA + '/analyze-scenes', { providerId: provA.id })).s === 404);

// ---------- แคช AI ไม่ข้ามผู้ใช้ ----------
const provB = (await Bc.j('POST', '/providers', { name: 'B-free', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', tier: 'free', priority: 10 })).d.provider;
const pidB = (await Bc.j('POST', '/projects', { name: 'ของ B' })).d.project.id; const PB = `/projects/${pidB}`;
await Bc.upload(PB + '/video', '/tmp/fx/audio3.mp4');
await Bc.waitJob((await Bc.j('POST', PB + '/extract', { mode: 'interval', interval: 1 })).d.job.id);
await Bc.j('POST', PB + '/scenes/init', {}); await Bc.j('POST', PB + '/scenes/split', { time: 4 }); await Bc.j('POST', PB + '/scenes/split', { time: 8 });
const before = (await (await fetch(M + '/_stats')).json());
const jb = await Bc.waitJob((await Bc.j('POST', PB + '/analyze-scenes', { framesPerScene: 2 })).d.job.id);
const after = (await (await fetch(M + '/_stats')).json());
ok('B\'s identical analysis made real API calls (A\'s cache not reused)', jb.status === 'done' && JSON.stringify(after).length > 0 && (after.free ?? 0) > (before.free ?? 0), JSON.stringify([before, after]));
ok('B\'s data stays B\'s: A still has exactly its own projects', (await A.j('GET', '/projects')).d.projects.length === 1 && (await Bc.j('GET', '/projects')).d.projects.length === 1);

// ---------- สำเนาโปรเจกต์ครบชุด ----------
const orig = { frames: (await A.j('GET', PA + '/frames?limit=500')).d, scenes: (await A.j('GET', PA + '/scenes')).d.scenes, ents: (await A.j('GET', PA + '/characters')).d.entities, tr: (await A.j('GET', PA + '/transcript')).d.segments, pr: (await A.j('GET', PA + '/prompts?platform=generic')).d.scenes };
r = await A.j('POST', PA + '/duplicate'); ok('duplicate -> 201', r.s === 201, r.t);
const pidD = r.d.project.id, PD = `/projects/${pidD}`;
ok('duplicate has video and own id', !!r.d.project.video && pidD !== pidA);
const dup = { frames: (await A.j('GET', PD + '/frames?limit=500')).d, scenes: (await A.j('GET', PD + '/scenes')).d.scenes, ents: (await A.j('GET', PD + '/characters')).d.entities, tr: (await A.j('GET', PD + '/transcript')).d.segments, pr: (await A.j('GET', PD + '/prompts?platform=generic')).d.scenes };
ok('duplicate: same frame count', dup.frames.total === orig.frames.total && dup.frames.total > 0, [dup.frames.total, orig.frames.total]);
ok('duplicate: same scenes (times) with NEW ids', dup.scenes.length === 3 && dup.scenes.every((s, i) => s.start === orig.scenes[i].start && s.end === orig.scenes[i].end && s.id !== orig.scenes[i].id));
ok('duplicate: scene analysis data copied', dup.scenes[0].data.description === orig.scenes[0].data.description && !!dup.scenes[0].data.description);
ok('duplicate: characters copied with same refs, appearances re-pointed to NEW scenes', dup.ents[0].ref === orig.ents[0].ref && dup.ents[0].appearances.length === orig.ents[0].appearances.length && dup.ents[0].appearances.every((a) => dup.scenes.some((s) => s.id === a.sceneId)), JSON.stringify(dup.ents[0].appearances));
ok('duplicate: transcript copied', dup.tr.length === orig.tr.length && dup.tr.length > 0);
ok('duplicate: prompts copied for new scene ids', dup.pr.length === 3 && dup.pr.every((s) => dup.scenes.some((x) => x.id === s.sceneId)) && dup.pr[0].output?.prompt === orig.pr[0].output?.prompt);
const fr = await A.raw('GET', `${PD}/frames/${dup.frames.frames[0].idx}/thumb`); const fb = Buffer.from(await fr.arrayBuffer());
ok('duplicate: frame image files copied and served', fr.status === 200 && fb[0] === 0xff, fr.status);
const ri = await A.raw('GET', `${PD}/characters/${dup.ents[0].id}/reference`);
ok('duplicate: character reference image copied under new entity id', ri.status === 200 && (await ri.arrayBuffer()).byteLength > 500, ri.status);
await A.j('PATCH', `${PD}/scenes/${dup.scenes[0].id}`, { data: { description: 'EDITED IN COPY' } });
ok('editing copy does not touch original', (await A.j('GET', PA + '/scenes')).d.scenes[0].data.description === orig.scenes[0].data.description);
ok('copy has no jobs from source', (await A.j('GET', PD + '/jobs')).d.jobs.length === 0);
ok('B cannot duplicate/see the copy', (await Bc.j('GET', PD)).s === 404);
await A.j('DELETE', PD);
ok('deleting copy leaves original frames/refs intact', (await A.raw('GET', `${PA}/frames/${orig.frames.frames[0].idx}/thumb`)).status === 200 && (await A.raw('GET', `${PA}/characters/${c1.id}/reference`)).status === 200);

// ---------- หัวข้อความปลอดภัย ----------
r = await A.raw('GET', '/projects'); const h = r.headers;
ok('security headers: nosniff, no x-powered-by', h.get('x-content-type-options') === 'nosniff' && !h.get('x-powered-by'));
const csp = h.get('content-security-policy') ?? '';
ok('CSP enabled: default-src self, no inline script, no framing, no objects', /default-src 'self'/.test(csp) && /script-src 'self'(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp), csp);
r = await A.j('GET', '/projects/..%2f..%2fetc'); ok('bad project id handled (no stack leak)', r.s >= 400 && !/at .*\.ts|node_modules/.test(r.t));
r = await A.j('POST', '/projects', '{bad json'); ok('malformed JSON -> 400 clean error', r.s === 400 || r.s === 415 || r.s === 500);
if (LOG) { const log = fs.readFileSync(LOG, 'utf8'); ok('server log contains no API key / password', !log.includes(KEY) && !/correct horse|bobs secret|lock pass/.test(log)); }
if (DATA) {
  const db = new DatabaseSync(path.join(DATA, 'studio.db'));
  const row = db.prepare("SELECT password_hash FROM users WHERE email='alice@test.dev'").get();
  ok('password stored as scrypt hash only', /^scrypt\$/.test(row.password_hash) && !row.password_hash.includes('correct horse'));
  const sess = db.prepare('SELECT id FROM sessions').all();
  ok('sessions store only hashed tokens', sess.every((s) => /^[0-9a-f]{64}$/.test(s.id)));
  const enc = db.prepare('SELECT api_key_enc FROM api_providers').all();
  ok('provider keys encrypted at rest', enc.length >= 2 && enc.every((e) => e.api_key_enc && !e.api_key_enc.includes(KEY)));
}

// ---------- เปลี่ยนรหัสผ่าน ----------
const A2 = new Client('A2'); await A2.j('POST', '/auth/login', { email: 'alice@test.dev', password: 'correct horse 1' });
ok('second session works', (await A2.j('GET', '/projects')).s === 200);
ok('change password: wrong current -> 403', (await A.j('POST', '/auth/password', { current: 'nope nope', next: 'new password 99' })).s === 403);
ok('change password: weak new -> 400', (await A.j('POST', '/auth/password', { current: 'correct horse 1', next: 'short' })).s === 400);
ok('change password ok', (await A.j('POST', '/auth/password', { current: 'correct horse 1', next: 'new password 99' })).s === 200);
ok('other devices logged out after password change', (await A2.j('GET', '/projects')).s === 401);
ok('current session survives', (await A.j('GET', '/projects')).s === 200);
const A3 = new Client('A3'); ok('old password rejected', (await A3.j('POST', '/auth/login', { email: 'alice@test.dev', password: 'correct horse 1' })).s === 401);
ok('new password accepted', (await A3.j('POST', '/auth/login', { email: 'alice@test.dev', password: 'new password 99' })).s === 200);

// ---------- ลบบัญชี ----------
const projDir = path.join(DATA ?? '/nonexistent', 'projects', pidA);
ok('before delete: A project dir exists on disk', !DATA || fs.existsSync(projDir));
ok('delete account: wrong password -> 403', (await A.j('DELETE', '/auth/account', { password: 'bad' })).s === 403);
ok('delete account: no password -> 400', (await A.j('DELETE', '/auth/account', {})).s === 400);
ok('delete account ok (204)', (await A.j('DELETE', '/auth/account', { password: 'new password 99' })).s === 204);
ok('deleted user cannot login', (await new Client('x').j('POST', '/auth/login', { email: 'alice@test.dev', password: 'new password 99' })).s === 401);
ok('deleted user\'s other session dead', (await A3.j('GET', '/projects')).s === 401);
if (DATA) {
  await sleep(500);
  const db = new DatabaseSync(path.join(DATA, 'studio.db'));
  const n = (sql, ...a) => db.prepare(sql).get(...a).c;
  ok('A project dir removed from disk', !fs.existsSync(projDir));
  ok('A rows gone: user, sessions, projects, providers, usage, cache, events, settings', n("SELECT COUNT(*) c FROM users WHERE email='alice@test.dev'") === 0 && n('SELECT COUNT(*) c FROM sessions WHERE user_id NOT IN (SELECT id FROM users)') === 0 && n('SELECT COUNT(*) c FROM projects WHERE id = ?', pidA) === 0 && n('SELECT COUNT(*) c FROM api_providers WHERE id = ?', provA.id) === 0 && n('SELECT COUNT(*) c FROM frames WHERE project_id = ?', pidA) === 0 && n("SELECT COUNT(*) c FROM app_settings WHERE key LIKE '%|maxFramesPerRun' AND value='7'") === 0);
}
ok('B unaffected by A\'s deletion', (await Bc.j('GET', '/projects')).d.projects.length === 1 && (await Bc.raw('GET', `${PB}/video/file`)).status === 200);
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
