// ทดสอบ Phase 5 (Prompt Generator / Improver) ผ่าน HTTP API จริง — ต้องรัน server :8787 และ mock-ai :9911
import fs from 'node:fs';
const B = 'http://localhost:8787/api', M = 'http://localhost:9911', KEY = 'test-key-1234567890';
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n, c ? '' : x); };
const j = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch {} return { s: r.status, d, t }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = async () => (await fetch(M + '/_stats')).json();
async function waitJob(id, ms = 90000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const { d } = await j('GET', '/jobs/' + id); if (['done', 'error', 'cancelled'].includes(d.job.status)) return d.job; await sleep(300); } throw new Error('job timeout'); }
const mkProv = async (o) => (await j('POST', '/providers', o)).d.provider;

await fetch(M + '/_reset');
const p = (await j('POST', '/projects', { name: 'p5' })).d.project; const pid = p.id; const P = `/projects/${pid}`;
const f = new FormData(); f.append('video', new Blob([fs.readFileSync('/tmp/fx/audio3.mp4')], { type: 'video/mp4' }), 'v.mp4'); await fetch(`${B}${P}/video`, { method: 'POST', body: f });
let r = await j('POST', P + '/prompts/generate', { platform: 'generic' });
ok('generate before scenes -> 409', r.s === 409, r.t);
let jb = (await j('POST', P + '/extract', { mode: 'interval', interval: 1 })).d.job; await waitJob(jb.id);
await j('POST', P + '/scenes/init', {}); await j('POST', P + '/scenes/split', { time: 4 }); await j('POST', P + '/scenes/split', { time: 8 });

// providers: free vision + ASR (for transcript) ----
const free = await mkProv({ name: 'Free', kind: 'openai_compat', baseUrl: M + '/free/v1', apiKey: KEY, model: 'vision-ok', audioModel: 'whisper-1', tier: 'free', priority: 10 });
r = await j('POST', P + '/analyze-scenes', { framesPerScene: 2 }); await waitJob(r.d.job.id);
jb = (await j('POST', P + '/transcribe', { engine: 'api', language: 'en' })).d.job; await waitJob(jb.id);
await j('POST', P + '/transcript/apply-scenes', {});
const chars = (await j('GET', P + '/characters')).d.entities;
ok('prerequisite: scenes analyzed with character C1', chars.length >= 1 && chars[0].ref === 'C1');

// ---- generate (no AI call) ----
const before = await stats();
r = await j('POST', P + '/prompts/generate', { platform: 'generic' });
ok('generate for 3 scenes', r.s === 200 && r.d.generated === 3, r.t);
ok('generation makes NO AI/API call (template only)', JSON.stringify(await stats()) === JSON.stringify(before));
let g = (await j('GET', P + '/prompts?platform=generic')).d;
ok('21 elements defined', g.elements.length === 21);
ok('4 platform adapters registered', ['generic', 'veo', 'kling', 'runway'].every((id) => g.adapters.some((a) => a.id === id)));
const s1 = g.scenes[0], s2 = g.scenes[1];
ok('all 21 keys present per scene', Object.keys(s1.elements).length === 21);
ok('character appearance carries C1 + library details', /C1/.test(s1.elements.characterAppearance.text) && s1.elements.characterAppearance.basis === 'analysis', JSON.stringify(s1.elements.characterAppearance));
ok('character consistency derived for C1', /C1/.test(s1.elements.characterConsistency.text));
ok('dialogue comes from transcript with basis=transcript (quoted)', s1.elements.dialogue.basis === 'transcript' && /"hello from mock"/.test(s1.elements.dialogue.text), JSON.stringify(s1.elements.dialogue));
ok('silent scene has no invented dialogue', s2.elements.dialogue.text === '' && s2.elements.dialogue.basis === 'unspecified');
ok('unknown details stay unspecified (shadows, music) and are listed as missing', s1.elements.shadows.basis === 'unspecified' && s1.missing.includes('shadows') && s1.missing.includes('backgroundMusic'), JSON.stringify(s1.missing));
ok('camera movement "unknown" not turned into text', s1.elements.cameraMovement.text === '' || s1.elements.cameraMovement.basis !== 'unspecified');
ok('negative prompt default labelled basis=default', s1.elements.negativePrompt.basis === 'default' && /blurry/.test(s1.elements.negativePrompt.text));
ok('scene 2 continuity references scene 1', /Scene 1/.test(s2.elements.continuityInstructions.text), s2.elements.continuityInstructions.text);
ok('scene 1 has no continuity (first scene)', s1.elements.continuityInstructions.basis === 'unspecified');
ok('output has prompt, negative, extras', s1.output.prompt.length > 50 && s1.output.negative && s1.output.extras.recommendedDuration > 0 && s1.output.extras.characterReference.includes('C1'));
ok('generic prompt includes Duration line', /Duration: 4 seconds/.test(s1.output.prompt), s1.output.prompt.slice(-60));

// ---- adapters ----
const gen = async (pl) => { await j('POST', P + '/prompts/generate', { platform: pl }); return (await j('GET', P + `/prompts?platform=${pl}`)).d.scenes; };
const veo = await gen('veo'), kling = await gen('kling'), runway = await gen('runway');
ok('veo: single flowing paragraph, dialogue inline', !veo[0].output.prompt.includes('\n') && /Dialogue — /.test(veo[0].output.prompt));
ok('kling: no audio in main prompt; audio instructions separate; negative kept', !/hello from mock/.test(kling[0].output.prompt) && /hello from mock/.test(kling[0].output.extras.audio) && kling[0].output.negative.length > 0);
ok('runway: no negative inside prompt + warns no negative field', !/blurry/.test(runway[0].output.prompt) && runway[0].output.extras.warnings.some((w) => /Negative/.test(w)));
ok('adapters make no integration claim (notes say verify with platform)', g.adapters.every((a) => a.notes.some((n) => /ตรวจ/.test(n))));
r = await j('POST', P + '/prompts/generate', { platform: 'sora' });
ok('unknown platform rejected', r.s === 400);
r = await j('GET', P + '/prompts?platform=../x');
ok('bad platform param rejected', r.s === 400);

// ---- editing ----
const sid = s1.sceneId;
r = await j('PATCH', `${P}/prompts/${sid}/elements`, { cameraMovement: 'slow dolly in' });
ok('edit element', r.s === 200 && r.d.elements.cameraMovement.edited === true);
g = (await j('GET', P + '/prompts?platform=veo')).d;
ok('edit propagates to all platform renders', /slow dolly in/.test(g.scenes[0].output.prompt) && /slow dolly in/.test((await j('GET', P + '/prompts?platform=kling')).d.scenes[0].output.prompt));
r = await j('PATCH', `${P}/prompts/${sid}/elements`, { nonsense: 'x' });
ok('unknown element key rejected', r.s === 400);
r = await j('PATCH', `${P}/prompts/${sid}/veo`, { prompt: 'MY OWN PROMPT', negative: 'none' });
ok('edit final prompt text', r.s === 200);
await j('PATCH', `${P}/prompts/${sid}/elements`, { lighting: 'neon glow' });
g = (await j('GET', P + '/prompts?platform=veo')).d;
ok('user-edited text survives element edit; flagged edited', g.scenes[0].output.prompt === 'MY OWN PROMPT' && g.scenes[0].output.edited === true);
await j('POST', P + '/prompts/generate', { platform: 'veo' });
g = (await j('GET', P + '/prompts?platform=veo')).d;
ok('regenerate keeps user-edited text & elements', g.scenes[0].output.prompt === 'MY OWN PROMPT' && g.scenes[0].elements.cameraMovement.text === 'slow dolly in');
await j('POST', `${P}/prompts/${sid}/veo/rerender`, {});
g = (await j('GET', P + '/prompts?platform=veo')).d;
ok('rerender replaces edited text from elements', /neon glow/.test(g.scenes[0].output.prompt) && !g.scenes[0].output.edited);
await j('POST', P + '/prompts/generate', { platform: 'veo', overwriteEdited: true });
g = (await j('GET', P + '/prompts?platform=veo')).d;
ok('overwriteEdited resets elements', g.scenes[0].elements.cameraMovement.edited !== true);

// ---- improver ----
await j('PATCH', `/providers/${free.id}`, { enabled: false });
const paid = await mkProv({ name: 'Paid', kind: 'openai_compat', baseUrl: M + '/paid/v1', apiKey: KEY, model: 'vision-ok', tier: 'paid', priority: 1 });
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, {});
ok('improver: paid-only -> needs_approval, no call', r.s === 409 && r.d.code === 'needs_approval' && (await stats()).improve === undefined, r.t);
await j('PATCH', `/providers/${paid.id}`, { enabled: false });
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, {});
ok('improver: no provider -> 409 no_provider', r.s === 409 && r.d.code === 'no_provider');
await j('PATCH', `/providers/${free.id}`, { enabled: true });
const orig = (await j('GET', P + '/prompts?platform=generic')).d.scenes[0].output.prompt;
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, { focus: ['camera', 'missing'] });
ok('rewrite returns pending improvement with original/improved/changes', r.s === 200 && r.d.improvement.status === 'pending' && r.d.improvement.original === orig && r.d.improvement.improved.startsWith(orig) && r.d.improvement.result.changes.length === 1, r.t.slice(0, 300));
ok('exactly one API call used', (await stats()).improve === 1);
ok('no warnings when refs/quotes preserved', r.d.improvement.result.warnings.length === 0, JSON.stringify(r.d.improvement.result.warnings));
ok('missing details reported, not invented', r.d.improvement.result.missing.includes('shadows') && !/shadows/i.test(r.d.improvement.improved.replace(orig, '')));
const imp1 = r.d.improvement;
let cur = (await j('GET', P + '/prompts?platform=generic')).d.scenes[0];
ok('pending proposal does NOT change the live prompt', cur.output.prompt === orig && cur.pendingImprovement?.id === imp1.id);
r = await j('POST', `${P}/prompts/improvements/${imp1.id}/reject`, {});
cur = (await j('GET', P + '/prompts?platform=generic')).d.scenes[0];
ok('reject keeps original', r.s === 200 && cur.output.prompt === orig && !cur.pendingImprovement);
r = await j('POST', `${P}/prompts/improvements/${imp1.id}/accept`, {});
ok('cannot accept a decided proposal', r.s === 409);
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, { focus: ['camera', 'missing'] }); const imp2 = r.d.improvement;
ok('cache: same request again costs no API call', (await stats()).improve === 1 && r.d.cached === true, JSON.stringify(await stats()));
r = await j('POST', `${P}/prompts/improvements/${imp2.id}/accept`, {});
cur = (await j('GET', P + '/prompts?platform=generic')).d.scenes[0];
ok('accept applies improved text, marks edited/improved', r.s === 200 && cur.output.prompt === imp2.improved && cur.output.edited && cur.output.source === 'improved');
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, { mode: 'review' });
ok('review mode returns issues, no rewritten text', r.s === 200 && r.d.improvement.improved === null && r.d.improvement.result.issues.length === 1, r.t.slice(0, 200));
r = await j('POST', `${P}/prompts/improvements/${r.d.improvement.id}/accept`, {});
ok('review proposal cannot be "accepted"', r.s === 409);
// preservation guard
await j('PATCH', `/providers/${free.id}`, { model: 'drop-ref' });
await j('PATCH', `${P}/prompts/${sid}/generic`, { prompt: 'C1 walks and says "good morning" for 3 seconds.' });
r = await j('POST', `${P}/prompts/${sid}/generic/improve`, { focus: ['character'] });
const w = r.d.improvement.result.warnings.join(' | ');
ok('guard warns: dropped C1, lost quote, invented O9', /C1/.test(w) && /good morning/.test(w) && /O9/.test(w), w);
// ---- long scene -> multiple shots ----
await j('PATCH', `/providers/${free.id}`, { model: 'vision-ok' });
const sc = (await j('GET', P + '/scenes')).d.scenes;
await j('POST', `${P}/scenes/${sc[0].id}/merge-next`, {}); await j('POST', `${P}/scenes/${(await j('GET', P + '/scenes')).d.scenes[0].id}/merge-next`, {});
await j('POST', P + '/prompts/generate', { platform: 'veo' });
const one = (await j('GET', P + '/prompts?platform=veo')).d.scenes;
const longScene = one.find((x) => x.duration > 10);
ok('12s scene on veo -> 2 shots recommended, duration clamped to 8', longScene?.output.extras.shots === 2 && longScene.output.extras.recommendedDuration === 8 && longScene.output.extras.warnings.some((x) => /แบ่งเป็น 2 ช็อต/.test(x)), JSON.stringify(longScene?.output.extras));
ok('api key never in prompt responses', !(await j('GET', P + '/prompts?platform=veo')).t.includes(KEY));
console.log(`\n${pass}/${pass + fail} PASS`); process.exit(fail ? 1 : 0);
