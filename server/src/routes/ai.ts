import { encrypt as encryptSecret } from '../ai/crypto.js';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import * as repo from '../repo.js';
import { uid } from '../context.js';
import * as q from '../jobs/queue.js';
import * as sr from '../scenesRepo.js';
import * as P from '../ai/providers.js';
import { generate as adapterGenerate, listModels, ProviderError } from '../ai/adapters.js';
import { cacheStats, quotaStatus, usageHistory, usageSummary } from '../ai/usage.js';
import { cacheGet, hasCache } from '../ai/gateway.js';
import { framePromptText, loadFrameImage, type AnalyzeFramesParams } from '../jobs/analyzeFrames.js';
import type { AnalyzeScenesParams } from '../jobs/analyzeScenes.js';
import { providerPlan } from '../jobs/aiCommon.js';
import { FRAME_SYSTEM } from '../ai/prompts.js';
import { loadProject } from './projects.js';

export const aiRouter = Router();
const bad = (res: any, msg: string, extra: object = {}) => res.status(400).json({ error: msg, ...extra });

// ---------- providers ----------
const providerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['ollama', 'openai_compat', 'gemini']),
  baseUrl: z.string().trim().min(1).max(300),
  apiKey: z.string().trim().max(500).nullable().optional(),
  model: z.string().trim().min(1).max(120),
  tier: z.enum(['local', 'free', 'paid']),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(10000).optional(),
  dailyLimit: z.number().int().min(1).max(10_000_000).nullable().optional(),
  minuteLimit: z.number().int().min(1).max(100_000).nullable().optional(),
  priceIn: z.number().min(0).max(10_000).nullable().optional(),
  priceOut: z.number().min(0).max(10_000).nullable().optional(),
  audioModel: z.string().trim().max(120).nullable().optional(),
});

const withQuota = (p: P.ProviderRow) => ({ ...P.publicProvider(p), quota: quotaStatus(p) });

aiRouter.get('/providers', (_req, res) => res.json({ providers: P.listProviders().map(withQuota), defaults: P.DEFAULT_URLS }));

aiRouter.post('/providers', (req, res) => {
  const r = providerSchema.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  try { res.status(201).json({ provider: withQuota(P.createProvider(r.data)) }); } catch (e: any) { bad(res, e.message); }
});

aiRouter.patch('/providers/:id', (req, res) => {
  if (!repo.ID_RE.test(req.params.id)) return res.status(404).json({ error: 'ไม่พบ Provider' });
  const r = providerSchema.partial().safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  try {
    const p = P.updateProvider(req.params.id, r.data);
    if (!p) return res.status(404).json({ error: 'ไม่พบ Provider' });
    res.json({ provider: withQuota(p) });
  } catch (e: any) { bad(res, e.message); }
});

aiRouter.delete('/providers/:id', (req, res) => {
  if (!repo.ID_RE.test(req.params.id) || !P.deleteProvider(req.params.id)) return res.status(404).json({ error: 'ไม่พบ Provider' });
  res.status(204).end();
});

/** ดึงรายชื่อโมเดลจากค่าที่ยังไม่บันทึก (ใช้ในฟอร์มเพิ่ม Provider) — ไม่เก็บอะไรลงฐานข้อมูล; ถ้าส่ง providerId และไม่ส่ง apiKey จะใช้ key ที่เก็บไว้ */
aiRouter.post('/providers/models', async (req, res) => {
  const r = z.object({ kind: z.enum(['ollama', 'openai_compat', 'gemini']), baseUrl: z.string().max(300), apiKey: z.string().max(500).nullish(), providerId: z.string().optional() }).safeParse(req.body);
  if (!r.success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  try {
    P.assertSafeUrl(r.data.baseUrl);
    const saved = r.data.providerId && repo.ID_RE.test(r.data.providerId) ? P.getProvider(r.data.providerId) : undefined;
    const tmp = {
      id: 'tmp', user_id: uid(), name: 'tmp', kind: r.data.kind, base_url: r.data.baseUrl.replace(/\/+$/, ''),
      api_key_enc: r.data.apiKey ? encryptSecret(r.data.apiKey) : saved?.api_key_enc ?? null, model: '', tier: 'free', enabled: 1, priority: 0,
      daily_limit: null, minute_limit: null, price_in: null, price_out: null, last_test_at: null, last_test_ok: null, last_test_msg: null, last_rate_info: null, created_at: '',
    } as unknown as P.ProviderRow;
    res.json({ models: (await listModels(tmp)).slice(0, 300) });
  } catch (e: any) { res.status(502).json({ error: r.data.apiKey ? String(e.message).split(r.data.apiKey).join('***') : P.redact(String(e.message)) }); }
});

aiRouter.get('/providers/:id/models', async (req, res) => {
  const p = repo.ID_RE.test(req.params.id) ? P.getProvider(req.params.id) : undefined;
  if (!p) return res.status(404).json({ error: 'ไม่พบ Provider' });
  try { res.json({ models: (await listModels(p)).slice(0, 300) }); }
  catch (e: any) { res.status(502).json({ error: P.redact(e.message, p) }); }
});

/** ทดสอบการเชื่อมต่อ: ดึงรายชื่อโมเดลก่อน (ไม่เสียโควตา) ถ้า Provider ไม่มี endpoint นี้หรือผู้ใช้ขอ จึงยิงคำขอจริง 1 ครั้ง */
aiRouter.post('/providers/:id/test', async (req, res) => {
  const p = repo.ID_RE.test(req.params.id) ? P.getProvider(req.params.id) : undefined;
  if (!p) return res.status(404).json({ error: 'ไม่พบ Provider' });
  const wantGenerate = req.body?.generate === true;
  const t0 = Date.now();
  const result: { ok: boolean; message: string; latencyMs: number; modelFound: boolean | null; models?: string[]; usedQuota: boolean } = { ok: false, message: '', latencyMs: 0, modelFound: null, usedQuota: false };
  try {
    let needGen = wantGenerate;
    if (!wantGenerate) {
      try {
        const models = await listModels(p);
        result.models = models.slice(0, 100);
        result.modelFound = models.length ? models.some((m) => m === p.model || m === `${p.model}:latest`) : null;
        if (result.modelFound === false) { result.message = `เชื่อมต่อได้ แต่ไม่พบโมเดล "${p.model}" ในรายการของ Provider`; }
        else result.ok = true;
      } catch (e: any) {
        if (e instanceof ProviderError && p.kind === 'openai_compat' && (e.status === 404 || e.status === 405)) needGen = true;
        else throw e;
      }
    }
    if (needGen) {
      const out = await adapterGenerate(p, { system: 'Reply with the single word OK.', prompt: 'ping', images: [], json: false, maxTokens: 8 });
      result.usedQuota = true; result.ok = true; result.message = `ทดสอบเรียกโมเดลสำเร็จ (ตอบกลับ ${out.text.slice(0, 20).trim()})`;
      const { recordUsage } = await import('../ai/usage.js');
      recordUsage({ providerId: p.id, providerName: p.name, projectId: null, purpose: 'test', model: p.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens, ok: true });
    } else if (result.ok) result.message = 'เชื่อมต่อสำเร็จ และพบโมเดลที่เลือก';
  } catch (e: any) {
    result.ok = false;
    result.message = P.redact(e instanceof ProviderError ? e.message : `ผิดพลาด: ${e?.message ?? e}`, p);
    if (e instanceof ProviderError && p.kind === 'ollama' && e.status === null) result.message += ' — ตรวจว่าติดตั้งและเปิด Ollama บนเครื่องเดียวกับ Backend แล้ว';
  }
  result.latencyMs = Date.now() - t0;
  db.prepare('UPDATE api_providers SET last_test_at = ?, last_test_ok = ?, last_test_msg = ? WHERE id = ?').run(repo.now(), result.ok ? 1 : 0, result.message.slice(0, 300), p.id);
  res.json({ test: result, provider: withQuota(P.getProvider(p.id)!) });
});

aiRouter.get('/ai/usage', (_req, res) => {
  const providers = P.listProviders();
  res.json({ summary: usageSummary(providers), history: usageHistory(100), cache: cacheStats() });
});

const settingsSchema = z.object({
  economyMode: z.boolean().optional(), quality: z.enum(['low', 'standard', 'high']).optional(),
  maxFramesPerRun: z.number().int().min(1).max(5000).optional(), maxRequestsPerRun: z.number().int().min(1).max(10000).optional(),
  language: z.enum(['en', 'th']).optional(),
});
aiRouter.get('/ai/settings', (_req, res) => res.json({ settings: P.getSettings() }));
aiRouter.put('/ai/settings', (req, res) => {
  const r = settingsSchema.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  res.json({ settings: P.saveSettings(r.data) });
});

// ---------- analysis (frames) ----------
const runSchema = z.object({
  providerId: z.string().nullable().optional(),
  approvedProviders: z.array(z.string()).max(20).default([]),
  quality: z.enum(['low', 'standard', 'high']).optional(),
  economy: z.boolean().optional(),
  language: z.enum(['en', 'th']).optional(),
  maxRequests: z.number().int().min(1).max(10000).optional(),
});
const framesRun = runSchema.extend({
  frameIdxs: z.array(z.number().int().min(1)).min(1).max(5000).optional(),
  all: z.boolean().optional(),
  force: z.boolean().default(false),
});
const scenesRun = runSchema.extend({
  sceneIds: z.array(z.string()).max(500).nullable().optional(),
  framesPerScene: z.number().int().min(1).max(6).optional(),
  overwriteEdited: z.boolean().default(false),
});

function gatePlan(res: any, providerId: string | null | undefined, approved: string[]) {
  const plan = providerPlan(providerId, approved);
  if (!plan.primary) {
    const needsApproval = P.listProviders().filter((p) => p.enabled && p.tier === 'paid' && !approved.includes(p.id));
    res.status(409).json({
      error: 'ไม่มี Provider ที่ใช้ได้: ' + (plan.reasons.join('; ') || 'ยังไม่ได้ตั้งค่า Provider ในหน้า API Settings'),
      code: needsApproval.length ? 'needs_approval' : 'no_provider',
      needsApproval: needsApproval.map((p) => ({ id: p.id, name: p.name, model: p.model })),
    });
    return null;
  }
  // ผู้ใช้เลือก provider ที่มีค่าใช้จ่ายแต่ยังไม่อนุมัติ -> ห้ามเงียบ ๆ ไปใช้ตัวอื่น ให้ขออนุมัติชัดเจน
  const chosen = providerId ? P.getProvider(providerId) : undefined;
  if (chosen && chosen.enabled && chosen.tier === 'paid' && !approved.includes(chosen.id)) {
    res.status(409).json({ error: `"${chosen.name}" เป็นบริการที่อาจมีค่าใช้จ่าย ต้องได้รับการอนุมัติก่อนเริ่มงาน`, code: 'needs_approval', needsApproval: [{ id: chosen.id, name: chosen.name, model: chosen.model }] });
    return null;
  }
  return plan;
}

function resolveFrameIdxs(pid: string, body: z.infer<typeof framesRun>, cap: number): { idxs: number[] } | { error: string } {
  const total = (db.prepare('SELECT COUNT(*) AS c FROM frames WHERE project_id = ?').get(pid) as any).c as number;
  if (!total) return { error: 'ยังไม่ได้แยกเฟรม ไปที่ Frame Explorer ก่อน' };
  let idxs: number[];
  if (body.all) idxs = (db.prepare('SELECT idx FROM frames WHERE project_id = ? ORDER BY idx').all(pid) as any[]).map((r) => r.idx);
  else if (body.frameIdxs?.length) {
    const ok = new Set((db.prepare(`SELECT idx FROM frames WHERE project_id = ? AND idx IN (${body.frameIdxs.map(() => '?').join(',')})`).all(pid, ...body.frameIdxs) as any[]).map((r) => r.idx));
    idxs = [...new Set(body.frameIdxs)].filter((i) => ok.has(i));
  } else return { error: 'เลือกเฟรมที่จะวิเคราะห์ หรือระบุ all' };
  if (!idxs.length) return { error: 'ไม่พบเฟรมที่เลือก' };
  if (idxs.length > cap) return { error: `เลือก ${idxs.length} เฟรม เกินขีดจำกัดต่อการรัน (${cap} เฟรม) ปรับได้ใน API Settings หรือเลือกเฟรมให้น้อยลง` };
  return { idxs };
}

aiRouter.post('/projects/:id/analyze-frames/preview', loadProject, async (req, res) => {
  const r = framesRun.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  const s = P.getSettings();
  const pid = req.params.id;
  const sel = resolveFrameIdxs(pid, r.data, s.maxFramesPerRun);
  if ('error' in sel) return bad(res, sel.error);
  const quality = r.data.quality ?? s.quality, lang = r.data.language ?? s.language;
  const plan = providerPlan(r.data.providerId, r.data.approvedProviders);
  const done = new Set((db.prepare('SELECT frame_idx FROM frame_analysis WHERE project_id = ?').all(pid) as any[]).map((x) => x.frame_idx));
  const todo = r.data.force ? sel.idxs : sel.idxs.filter((i) => !done.has(i));
  let cached = 0;
  if (todo.length <= 300 && plan.primary) {
    const ts = new Map<number, number>((db.prepare('SELECT idx, ts FROM frames WHERE project_id = ?').all(pid) as any[]).map((x) => [x.idx, x.ts]));
    for (const i of todo) {
      try { if (hasCache({ purpose: 'x', projectId: pid, system: FRAME_SYSTEM(lang), prompt: framePromptText(ts.get(i) ?? 0), images: [await loadFrameImage(pid, i, quality)] }, { providerId: r.data.providerId, approvedProviders: r.data.approvedProviders })) cached++; } catch { /* ignore */ }
    }
  }
  res.json({
    selected: sel.idxs.length, alreadyAnalyzed: sel.idxs.length - todo.length, toProcess: todo.length, cachedResponses: cached,
    maxApiCalls: Math.min(todo.length - cached, r.data.maxRequests ?? s.maxRequestsPerRun), images: todo.length, quality, economy: r.data.economy ?? s.economyMode,
    economyNote: (r.data.economy ?? s.economyMode) ? 'โหมดประหยัด: ข้ามเฟรมที่เกือบเหมือนเฟรมก่อนหน้า จึงเรียก API น้อยกว่าที่แสดงได้' : null,
    plan, cacheCheckSkipped: todo.length > 300,
  });
});

aiRouter.post('/projects/:id/analyze-frames', loadProject, (req, res) => {
  const r = framesRun.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  const s = P.getSettings();
  const sel = resolveFrameIdxs(req.params.id, r.data, s.maxFramesPerRun);
  if ('error' in sel) return bad(res, sel.error);
  if (!gatePlan(res, r.data.providerId, r.data.approvedProviders)) return;
  const params: AnalyzeFramesParams = {
    frameIdxs: sel.idxs, quality: r.data.quality ?? s.quality, providerId: r.data.providerId ?? null, approvedProviders: r.data.approvedProviders,
    economy: r.data.economy ?? s.economyMode, maxRequests: r.data.maxRequests ?? s.maxRequestsPerRun, language: r.data.language ?? s.language, force: r.data.force,
  };
  try { res.status(202).json({ job: q.mapJob(q.enqueue(req.params.id, 'analyze_frames', params)) }); }
  catch (e: any) { res.status(e instanceof q.ActiveJobError ? 409 : 500).json({ error: e.message }); }
});

aiRouter.get('/projects/:id/frame-analysis', loadProject, (req, res) => {
  const rows = db.prepare('SELECT frame_idx, reused_from, cached FROM frame_analysis WHERE project_id = ? ORDER BY frame_idx').all(req.params.id) as any[];
  res.json({ analyzed: rows.map((r) => ({ idx: r.frame_idx, reusedFrom: r.reused_from, cached: !!r.cached })) });
});

aiRouter.get('/projects/:id/frame-analysis/:idx', loadProject, (req, res) => {
  const r = db.prepare('SELECT result, provider_name, model, cached, reused_from, created_at FROM frame_analysis WHERE project_id = ? AND frame_idx = ?').get(req.params.id, Number(req.params.idx)) as any;
  if (!r) return res.status(404).json({ error: 'ยังไม่ได้วิเคราะห์เฟรมนี้' });
  res.json({ analysis: { ...JSON.parse(r.result), provider: r.provider_name, model: r.model, cached: !!r.cached, reusedFrom: r.reused_from, createdAt: r.created_at } });
});

// ---------- analysis (scenes) ----------
function sceneParams(pid: string, body: z.infer<typeof scenesRun>) {
  const s = P.getSettings();
  const scenes = sr.listScenes(pid);
  const ids = body.sceneIds?.length ? body.sceneIds : null;
  const targets = scenes.filter((x) => !ids || ids.includes(x.id));
  const params: AnalyzeScenesParams = {
    sceneIds: ids, framesPerScene: body.framesPerScene ?? (body.economy ?? s.economyMode ? 2 : 3), quality: body.quality ?? s.quality,
    providerId: body.providerId ?? null, approvedProviders: body.approvedProviders, maxRequests: body.maxRequests ?? s.maxRequestsPerRun,
    language: body.language ?? s.language, overwriteEdited: body.overwriteEdited,
  };
  return { params, scenes, targets };
}

aiRouter.post('/projects/:id/analyze-scenes/preview', loadProject, (req, res) => {
  const r = scenesRun.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  const { params, targets } = sceneParams(req.params.id, r.data);
  if (!targets.length) return bad(res, 'ยังไม่มี Scene ให้วิเคราะห์ ตรวจจับ Scene ก่อน');
  res.json({ scenes: targets.length, images: targets.length * params.framesPerScene, maxApiCalls: Math.min(targets.length, params.maxRequests), framesPerScene: params.framesPerScene, quality: params.quality, plan: providerPlan(params.providerId, params.approvedProviders), note: 'ผลที่เคยได้จาก cache จะไม่เรียก API ซ้ำ' });
});

aiRouter.post('/projects/:id/analyze-scenes', loadProject, (req, res) => {
  const r = scenesRun.safeParse(req.body);
  if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  const { params, targets } = sceneParams(req.params.id, r.data);
  if (!targets.length) return bad(res, 'ยังไม่มี Scene ให้วิเคราะห์ ตรวจจับ Scene ก่อน');
  if (!gatePlan(res, params.providerId, params.approvedProviders)) return;
  try { res.status(202).json({ job: q.mapJob(q.enqueue(req.params.id, 'analyze_scenes', params)) }); }
  catch (e: any) { res.status(e instanceof q.ActiveJobError ? 409 : 500).json({ error: e.message }); }
});

void cacheGet;
