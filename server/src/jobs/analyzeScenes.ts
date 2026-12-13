import path from 'node:path';
import { db } from '../db.js';
import { paths } from '../config.js';
import * as repo from '../repo.js';
import * as sr from '../scenesRepo.js';
import * as ent from '../entities.js';
import { grabFrame } from '../media.js';
import { setProgress, type JobRow } from './queue.js';
import { cancelSignal } from './aiCommon.js';
import { generate, LimitReachedError } from '../ai/gateway.js';
import { ProviderError } from '../ai/adapters.js';
import { normalizeScene, ParseError, parseModelJson, prepImage, PROMPT_VERSION, SCENE_AI_FIELDS, SCENE_SYSTEM, scenePrompt, type Quality } from '../ai/prompts.js';

export interface AnalyzeScenesParams {
  sceneIds: string[] | null; framesPerScene: number; quality: Quality; providerId?: string | null; approvedProviders: string[];
  maxRequests: number; language: 'en' | 'th'; overwriteEdited: boolean;
}

export function sampleTimes(start: number, end: number, k: number): number[] {
  const d = end - start;
  return Array.from({ length: k }, (_, i) => Math.round((start + ((i + 0.5) / k) * d) * 1000) / 1000);
}

function transcriptFor(pid: string, start: number, end: number): string | undefined {
  try {
    const rows = db.prepare('SELECT start_ts, end_ts, speaker, text FROM transcript_segments WHERE project_id = ? AND end_ts > ? AND start_ts < ? ORDER BY start_ts').all(pid, start, end) as any[];
    if (!rows.length) return undefined;
    return rows.map((r) => `[${r.start_ts.toFixed(1)}-${r.end_ts.toFixed(1)}] ${r.speaker ? r.speaker + ': ' : ''}${r.text}`).join('\n').slice(0, 2000);
  } catch { return undefined; } // ยังไม่มีตาราง/ข้อมูลเสียง
}

const FILLABLE = ['face', 'hairStyle', 'hairColor', 'clothing', 'body', 'accessories', 'personalityEvidence'] as const;

export async function runAnalyzeScenes(job: JobRow) {
  const p = JSON.parse(job.params) as AnalyzeScenesParams;
  const pid = job.project_id;
  const files = repo.getVideoFiles(pid);
  if (!files) throw new Error('โปรเจกต์ไม่มีวิดีโอ');
  const src = path.join(paths.project(pid), files.stored_name);
  const all = sr.listScenes(pid);
  const targets = all.filter((s) => !p.sceneIds || p.sceneIds.includes(s.id));
  const cs = cancelSignal(job.id);
  const counter = { n: 0, max: p.maxRequests };
  const policy = { providerId: p.providerId, approvedProviders: p.approvedProviders, counter, signal: cs.signal };
  const stat = { analyzed: 0, cached: 0, failed: 0, stoppedByLimit: false, stopReason: '', apiCalls: 0, lastError: '' };
  let consecutiveFail = 0;
  try {
    for (let n = 0; n < targets.length; n++) {
      cs.check();
      const s = targets[n]!;
      setProgress(job.id, (n / targets.length) * 100, `วิเคราะห์ Scene ${s.idx + 1} (${n + 1}/${targets.length})`);
      const times = sampleTimes(s.start_ts, s.end_ts, p.framesPerScene);
      let images: Buffer[];
      try { images = await Promise.all(times.map(async (t) => prepImage(await grabFrame(src, t, 1280), p.quality))); }
      catch (e: any) { stat.failed++; stat.lastError = `Scene ${s.idx + 1}: ${e.message}`; continue; }

      const chars = ent.listEntities(pid, 'character'), objs = ent.listEntities(pid, 'object');
      const idxInAll = all.findIndex((x) => x.id === s.id);
      const prev = all[idxInAll - 1];
      const prevDesc = prev ? String(JSON.parse(prev.data).description ?? '') : '';
      const prompt = scenePrompt({
        start: s.start_ts, end: s.end_ts, times, prevSummary: prevDesc || undefined,
        characters: chars.map((e) => ({ ref: e.ref, name: e.name, summary: ent.summaryOf(e) })),
        objects: objs.map((e) => ({ ref: e.ref, name: e.name, summary: ent.summaryOf(e) })),
        transcript: transcriptFor(pid, s.start_ts, s.end_ts),
      }) + `\n[prompt ${PROMPT_VERSION}]`;

      const before = counter.n;
      try {
        const call = (extra = '') => generate({ purpose: 'scene_analysis', projectId: pid, system: SCENE_SYSTEM(p.language), prompt: prompt + extra, images }, policy);
        let res = await call(), parsed;
        try { parsed = normalizeScene(parseModelJson(res.text)); }
        catch (e) { if (!(e instanceof ParseError)) throw e; res = await call('\nIMPORTANT: respond with ONE valid JSON object only.'); parsed = normalizeScene(parseModelJson(res.text)); }
        applyScene(pid, s.id, parsed, { provider: res.providerName, model: res.model, times, quality: p.quality, overwrite: p.overwriteEdited });
        res.cached ? stat.cached++ : stat.analyzed++;
        consecutiveFail = 0;
      } catch (e: any) {
        if (e instanceof LimitReachedError) { stat.stoppedByLimit = true; stat.stopReason = e.message; break; }
        if (e?.message === 'ถูกยกเลิก') cs.check();
        stat.failed++; consecutiveFail++;
        stat.lastError = `Scene ${s.idx + 1}: ${String(e?.message ?? e)}`;
        if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) throw new Error(`Provider ปฏิเสธการเข้าถึง: ${stat.lastError}`);
        if (consecutiveFail >= 3) throw new Error(`ผิดพลาดต่อเนื่อง 3 Scene: ${stat.lastError}`);
      } finally { stat.apiCalls += counter.n - before; }
    }
  } finally { cs.stop(); }
  return { ...stat, total: targets.length, lastError: stat.lastError || undefined };
}

function applyScene(pid: string, sceneId: string, a: ReturnType<typeof normalizeScene>, meta: { provider: string; model: string; times: number[]; quality: string; overwrite: boolean }) {
  // 1) ตัวละคร/วัตถุ -> Library (จับคู่ด้วย ref ที่โมเดลระบุ ไม่สร้างคนใหม่ถ้าอ้างถึงคนเดิม)
  ent.clearSceneAppearances(pid, sceneId);
  const charLabels: string[] = [], objLabels: string[] = [];
  for (const c of a.characters) {
    let e = c.ref ? ent.listEntities(pid, 'character').find((x) => x.ref === c.ref) : undefined;
    const base: Record<string, string> = {};
    for (const k of FILLABLE) if ((c as any)[k]) base[k] = (c as any)[k];
    if (!e) e = ent.createEntity(pid, 'character', c.name, { ...base, basis: c.basis }, 'ai');
    else {
      const cur = JSON.parse(e.data) as Record<string, unknown>;
      const fill: Record<string, string> = {};
      if (!cur.userEdited) for (const k of Object.keys(base)) if (!cur[k]) fill[k] = base[k]!; // ไม่เขียนทับข้อมูลเดิม/ที่ผู้ใช้แก้
      if (Object.keys(fill).length) db.prepare('UPDATE entities SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...cur, ...fill }), repo.now(), e.id);
    }
    ent.addAppearance(pid, e.id, sceneId, { position: c.position, action: c.action, expression: c.expression, clothing: c.clothing, basis: c.basis });
    charLabels.push(`${e.ref} ${e.name}`);
  }
  for (const o of a.objects) {
    let e = o.ref ? ent.listEntities(pid, 'object').find((x) => x.ref === o.ref) : undefined;
    if (!e) e = ent.createEntity(pid, 'object', o.name, { description: o.description, basis: o.basis }, 'ai');
    else {
      const cur = JSON.parse(e.data) as Record<string, unknown>;
      if (!cur.description && o.description && !cur.userEdited) db.prepare('UPDATE entities SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...cur, description: o.description }), repo.now(), e.id);
    }
    ent.addAppearance(pid, e.id, sceneId, { action: o.action, basis: o.basis });
    objLabels.push(`${e.ref} ${e.name}`);
  }

  // 2) ฟิลด์ของ Scene — เก็บผล AI พร้อมระบุ basis; ไม่ทับข้อความที่ผู้ใช้แก้เอง (เว้นแต่สั่งทับ)
  sr.mutateSceneData(pid, sceneId, (d) => {
    const prevAi = (d.ai?.fields ?? {}) as Record<string, { text: string }>;
    const fields: Record<string, unknown> = { ...(d.ai?.fields ?? {}) };
    const put = (key: string, f: { text: string; basis: string }) => {
      const userEdited = !!d[key] && (!prevAi[key] || d[key] !== prevAi[key].text);
      fields[key] = f;
      if (!userEdited || meta.overwrite) d[key] = f.text;
    };
    for (const k of SCENE_AI_FIELDS) put(k, a.fields[k]!);
    put('characters', { text: charLabels.join('; '), basis: charLabels.length ? 'observed' : 'unknown' });
    put('objects', { text: objLabels.join('; '), basis: objLabels.length ? 'observed' : 'unknown' });
    d.ai = { fields, provider: meta.provider, model: meta.model, at: repo.now(), sampleTimes: meta.times, quality: meta.quality };
  });
}
