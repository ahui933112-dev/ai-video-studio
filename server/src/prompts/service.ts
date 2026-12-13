import { db } from '../db.js';
import { newId, now } from '../repo.js';
import * as sr from '../scenesRepo.js';
import { composeElements, ELEMENT_KEYS, missingKeys, sceneCharacters, type ElementKey, type Elements } from './elements.js';
import { getAdapter, listAdapters, type Rendered } from './adapters.js';

export interface OutputRow { project_id: string; scene_id: string; platform: string; prompt: string; negative: string; extras: string; text_edited: number; source: string; updated_at: string }
export class PromptError extends Error { constructor(m: string, public status = 400) { super(m); } }

export const getElements = (pid: string, sid: string): Elements | null => {
  const r = db.prepare('SELECT elements FROM prompt_elements WHERE project_id = ? AND scene_id = ?').get(pid, sid) as any;
  return r ? (JSON.parse(r.elements) as Elements) : null;
};
const saveElements = (pid: string, sid: string, el: Elements) =>
  db.prepare('INSERT INTO prompt_elements (project_id, scene_id, elements, updated_at) VALUES (?,?,?,?) ON CONFLICT(project_id, scene_id) DO UPDATE SET elements = excluded.elements, updated_at = excluded.updated_at')
    .run(pid, sid, JSON.stringify(el), now());
export const getOutput = (pid: string, sid: string, platform: string) =>
  db.prepare('SELECT * FROM prompt_outputs WHERE project_id = ? AND scene_id = ? AND platform = ?').get(pid, sid, platform) as unknown as OutputRow | undefined;
export const listOutputs = (pid: string, platform: string) =>
  db.prepare('SELECT * FROM prompt_outputs WHERE project_id = ? AND platform = ?').all(pid, platform) as unknown as OutputRow[];

export function render(pid: string, scene: sr.SceneRow, platform: string, el: Elements): Rendered {
  const a = getAdapter(platform); if (!a) throw new PromptError('ไม่รู้จักแพลตฟอร์มนี้', 400);
  const r = a.render({ elements: el, duration: scene.end_ts - scene.start_ts, sceneNumber: scene.idx + 1, characters: sceneCharacters(pid, scene.id) });
  (r.extras as any).forStart = scene.start_ts; (r.extras as any).forEnd = scene.end_ts; // ใช้ตรวจว่าเวลา Scene เปลี่ยนหลังสร้าง Prompt (stale)
  return r;
}

function saveOutput(pid: string, sid: string, platform: string, r: Rendered, opts: { textEdited?: boolean; keepText?: OutputRow } = {}) {
  const prompt = opts.keepText ? opts.keepText.prompt : r.prompt;
  const negative = opts.keepText ? opts.keepText.negative : r.negative;
  db.prepare(`INSERT INTO prompt_outputs (project_id, scene_id, platform, prompt, negative, extras, text_edited, source, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id, scene_id, platform) DO UPDATE SET prompt = excluded.prompt, negative = excluded.negative, extras = excluded.extras, text_edited = excluded.text_edited, source = excluded.source, updated_at = excluded.updated_at`)
    .run(pid, sid, platform, prompt, negative, JSON.stringify(r.extras), opts.keepText ? opts.keepText.text_edited : 0, opts.keepText ? opts.keepText.source : 'template', now());
}

/** สร้าง/รีเฟรช Prompt — องค์ประกอบ/ข้อความที่ผู้ใช้แก้เองจะไม่ถูกเขียนทับ เว้นแต่ overwriteEdited */
export function generate(pid: string, platform: string, sceneIds: string[] | null, overwriteEdited: boolean) {
  if (!getAdapter(platform)) throw new PromptError('ไม่รู้จักแพลตฟอร์มนี้');
  const scenes = sr.listScenes(pid).filter((s) => !sceneIds || sceneIds.includes(s.id));
  if (!scenes.length) throw new PromptError('ยังไม่มี Scene — ตรวจจับ Scene ก่อน', 409);
  let generated = 0, keptEdited = 0;
  for (const s of scenes) {
    const fresh = composeElements(pid, s);
    const old = getElements(pid, s.id);
    const el = { ...fresh } as Elements;
    if (old && !overwriteEdited) for (const k of ELEMENT_KEYS) if (old[k]?.edited) { el[k] = old[k]; keptEdited++; }
    saveElements(pid, s.id, el);
    const prev = getOutput(pid, s.id, platform);
    const r = render(pid, s, platform, el);
    saveOutput(pid, s.id, platform, r, prev?.text_edited && !overwriteEdited ? { keepText: prev } : {});
    generated++;
  }
  return { generated, keptEdited };
}

/** แก้องค์ประกอบ แล้วเรนเดอร์ใหม่ทุกแพลตฟอร์มที่มี (ยกเว้นข้อความที่ผู้ใช้แก้เอง) */
export function patchElements(pid: string, sid: string, patch: Partial<Record<ElementKey, string>>) {
  const s = sr.getScene(pid, sid); if (!s) throw new PromptError('ไม่พบ Scene', 404);
  const el = getElements(pid, sid) ?? composeElements(pid, s);
  for (const [k, v] of Object.entries(patch)) {
    if (!(ELEMENT_KEYS as string[]).includes(k)) throw new PromptError(`ไม่รู้จักองค์ประกอบ ${k}`);
    const text = String(v ?? '').trim();
    el[k as ElementKey] = text ? { text, basis: 'user', edited: true } : { text: '', basis: 'unspecified', edited: true };
  }
  saveElements(pid, sid, el);
  const rows = db.prepare('SELECT * FROM prompt_outputs WHERE project_id = ? AND scene_id = ?').all(pid, sid) as unknown as OutputRow[];
  for (const o of rows) saveOutput(pid, sid, o.platform, render(pid, s, o.platform, el), o.text_edited ? { keepText: o } : {});
  return el;
}

export function patchOutput(pid: string, sid: string, platform: string, b: { prompt?: string; negative?: string }) {
  const o = getOutput(pid, sid, platform); if (!o) throw new PromptError('ยังไม่ได้สร้าง Prompt ของ Scene นี้', 404);
  db.prepare('UPDATE prompt_outputs SET prompt = ?, negative = ?, text_edited = 1, updated_at = ? WHERE project_id = ? AND scene_id = ? AND platform = ?')
    .run(b.prompt ?? o.prompt, b.negative ?? o.negative, now(), pid, sid, platform);
}

export function rerender(pid: string, sid: string, platform: string) {
  const s = sr.getScene(pid, sid); if (!s) throw new PromptError('ไม่พบ Scene', 404);
  const el = getElements(pid, sid); if (!el) throw new PromptError('ยังไม่ได้สร้าง Prompt ของ Scene นี้', 404);
  saveOutput(pid, sid, platform, render(pid, s, platform, el));
}

export function overview(pid: string, platform: string) {
  const outs = new Map(listOutputs(pid, platform).map((o) => [o.scene_id, o]));
  return sr.listScenes(pid).map((s) => {
    const el = getElements(pid, s.id); const o = outs.get(s.id);
    return {
      sceneId: s.id, idx: s.idx, start: s.start_ts, end: s.end_ts, duration: s.end_ts - s.start_ts,
      elements: el, missing: el ? missingKeys(el) : null,
      output: o ? (() => { const x = JSON.parse(o.extras); return { prompt: o.prompt, negative: o.negative, extras: x, edited: !!o.text_edited, source: o.source, updatedAt: o.updated_at, stale: x.forStart !== undefined && (Math.abs(x.forStart - s.start_ts) > 1e-6 || Math.abs(x.forEnd - s.end_ts) > 1e-6) }; })() : null,
      pendingImprovement: pendingFor(pid, s.id, platform),
    };
  });
}

export const adapterInfo = () => listAdapters().map((a) => ({ id: a.id, name: a.name, clip: a.clip, supportsNegative: a.supportsNegative, supportsAudio: a.supportsAudio, notes: a.notes }));

// ---- improvements ----
export interface ImpRow { id: string; project_id: string; scene_id: string; platform: string; mode: string; original: string; improved: string | null; result: string; provider: string | null; model: string | null; status: string; created_at: string }
export const mapImp = (r: ImpRow) => ({ id: r.id, sceneId: r.scene_id, platform: r.platform, mode: r.mode, original: r.original, improved: r.improved, result: JSON.parse(r.result), provider: r.provider, model: r.model, status: r.status, createdAt: r.created_at });
export const pendingFor = (pid: string, sid: string, platform: string) => {
  const r = db.prepare("SELECT * FROM prompt_improvements WHERE project_id = ? AND scene_id = ? AND platform = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").get(pid, sid, platform) as unknown as ImpRow | undefined;
  return r ? mapImp(r) : null;
};
export const getImp = (pid: string, id: string) => db.prepare('SELECT * FROM prompt_improvements WHERE project_id = ? AND id = ?').get(pid, id) as unknown as ImpRow | undefined;
export function saveImp(pid: string, sid: string, platform: string, mode: string, original: string, improved: string | null, result: object, provider: string, model: string) {
  const id = newId();
  // ข้อเสนอเก่าที่ยังค้างของ Scene/แพลตฟอร์มเดียวกันถือว่าถูกแทนที่
  db.prepare("UPDATE prompt_improvements SET status = 'rejected' WHERE project_id = ? AND scene_id = ? AND platform = ? AND status = 'pending'").run(pid, sid, platform);
  db.prepare('INSERT INTO prompt_improvements (id, project_id, scene_id, platform, mode, original, improved, result, provider, model, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, pid, sid, platform, mode, original, improved, JSON.stringify(result), provider, model, 'pending', now());
  return id;
}
export function decideImp(pid: string, id: string, accept: boolean) {
  const r = getImp(pid, id); if (!r) throw new PromptError('ไม่พบข้อเสนอ', 404);
  if (r.status !== 'pending') throw new PromptError('ข้อเสนอนี้ถูกตัดสินใจไปแล้วหรือถูกแทนที่', 409);
  if (accept) {
    if (!r.improved) throw new PromptError('ข้อเสนอแบบ “ตรวจสอบ” ไม่มีข้อความใหม่ให้ยอมรับ', 409);
    const o = getOutput(pid, r.scene_id, r.platform); if (!o) throw new PromptError('ไม่พบ Prompt เดิม', 404);
    db.prepare("UPDATE prompt_outputs SET prompt = ?, text_edited = 1, source = 'improved', updated_at = ? WHERE project_id = ? AND scene_id = ? AND platform = ?").run(r.improved, now(), pid, r.scene_id, r.platform);
  }
  db.prepare('UPDATE prompt_improvements SET status = ? WHERE id = ?').run(accept ? 'accepted' : 'rejected', id);
}
