import { Router } from 'express';
import { z } from 'zod';
import * as q from '../prompts/service.js';
import { ELEMENT_KEYS, ELEMENTS } from '../prompts/elements.js';
import { FOCUS, improve } from '../prompts/improver.js';
import { eligibleProviders, LimitReachedError } from '../ai/gateway.js';
import { ProviderError } from '../ai/adapters.js';
import * as repo from '../repo.js';
import { getSettings } from '../ai/providers.js';
import { loadProject } from './projects.js';

export const promptsRouter = Router();
const bad = (res: any, m: string, status = 400, extra: object = {}) => res.status(status).json({ error: m, ...extra });
const platformOf = z.string().regex(/^[a-z0-9_-]{1,30}$/);
const wrap = (fn: () => unknown, res: any) => { try { res.json(fn()); } catch (e: any) { if (e instanceof q.PromptError) bad(res, e.message, e.status); else throw e; } };

promptsRouter.get('/projects/:id/prompts', loadProject, (req, res) => {
  const pl = platformOf.safeParse(req.query.platform ?? 'generic');
  if (!pl.success) return bad(res, 'แพลตฟอร์มไม่ถูกต้อง');
  res.json({ elements: ELEMENTS, adapters: q.adapterInfo(), platform: pl.data, scenes: q.overview(req.params.id, pl.data) });
});

promptsRouter.post('/projects/:id/prompts/generate', loadProject, (req, res) => {
  const r = z.object({ platform: platformOf, sceneIds: z.array(z.string()).max(2000).optional(), overwriteEdited: z.boolean().default(false) }).safeParse(req.body);
  if (!r.success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  wrap(() => q.generate(req.params.id, r.data.platform, r.data.sceneIds ?? null, r.data.overwriteEdited), res);
});

promptsRouter.patch('/projects/:id/prompts/:sceneId/elements', loadProject, (req, res) => {
  const shape = Object.fromEntries(ELEMENT_KEYS.map((k) => [k, z.string().max(3000).optional()]));
  const r = z.object(shape).strict().safeParse(req.body);
  if (!r.success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  wrap(() => ({ elements: q.patchElements(req.params.id, req.params.sceneId, r.data as any) }), res);
});

promptsRouter.patch('/projects/:id/prompts/:sceneId/:platform', loadProject, (req, res) => {
  const r = z.object({ prompt: z.string().max(12000).optional(), negative: z.string().max(3000).optional() }).safeParse(req.body);
  if (!r.success || !platformOf.safeParse(req.params.platform).success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  wrap(() => { q.patchOutput(req.params.id, req.params.sceneId, req.params.platform, r.data); return { ok: true }; }, res);
});

promptsRouter.post('/projects/:id/prompts/:sceneId/:platform/rerender', loadProject, (req, res) => {
  wrap(() => { q.rerender(req.params.id, req.params.sceneId, req.params.platform); return { ok: true }; }, res);
});

promptsRouter.post('/projects/:id/prompts/:sceneId/:platform/improve', loadProject, async (req, res) => {
  const r = z.object({
    mode: z.enum(['rewrite', 'review']).default('rewrite'), focus: z.array(z.enum(FOCUS)).max(7).default([]),
    providerId: z.string().nullish(), approvedProviders: z.array(z.string()).max(20).default([]),
  }).safeParse(req.body ?? {});
  if (!r.success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  const { id, sceneId, platform } = req.params as Record<string, string>;
  const out = q.getOutput(id, sceneId, platform);
  if (!out) return bad(res, 'ยังไม่ได้สร้าง Prompt ของ Scene นี้', 404);
  const policy = { providerId: r.data.providerId ?? null, approvedProviders: r.data.approvedProviders, counter: { n: 0, max: 1 } };
  const el = eligibleProviders(policy);
  if (!el.list.length) {
    const needs = (await import('../ai/providers.js')).listProviders().filter((p) => p.enabled && p.tier === 'paid' && !r.data.approvedProviders.includes(p.id));
    return bad(res, 'ไม่มี Provider ที่ใช้ได้: ' + (el.reasons.join('; ') || 'ยังไม่ได้ตั้งค่า (ไปที่ API Settings)'), 409,
      { code: needs.length ? 'needs_approval' : 'no_provider', needsApproval: needs.map((p) => ({ id: p.id, name: p.name, model: p.model })) });
  }
  try {
    const x = await improve({ platform, original: out.prompt, elements: q.getElements(id, sceneId), focus: r.data.focus, mode: r.data.mode, projectId: id }, policy);
    const iid = q.saveImp(id, sceneId, platform, r.data.mode, out.prompt, x.improved, x.result, x.res.providerName, x.res.model);
    res.json({ improvement: q.mapImp(q.getImp(id, iid)!), cached: x.res.cached });
  } catch (e: any) {
    if (e instanceof LimitReachedError || e instanceof ProviderError) return bad(res, e.message, 502);
    return bad(res, e.message ?? 'ปรับปรุงไม่สำเร็จ', 502);
  }
});

promptsRouter.post('/projects/:id/prompts/improvements/:iid/:decision', loadProject, (req, res) => {
  const d = req.params.decision;
  if ((d !== 'accept' && d !== 'reject') || !repo.ID_RE.test(req.params.iid)) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  wrap(() => { q.decideImp(req.params.id, req.params.iid, d === 'accept'); return { ok: true }; }, res);
});
void getSettings;
