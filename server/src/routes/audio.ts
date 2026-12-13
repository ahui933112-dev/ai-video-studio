import { Router } from 'express';
import { z } from 'zod';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import * as tr from '../transcriptRepo.js';
import { asrCandidates, CHUNK_SEC, WHISPER_MODELS, type TranscribeParams } from '../jobs/transcribe.js';
import { whisperAvailable } from '../media.js';
import { listProviders } from '../ai/providers.js';
import { quotaStatus } from '../ai/usage.js';
import { resolveRange } from './frames.js';
import { loadProject } from './projects.js';

export const audioRouter = Router();
const bad = (res: any, m: string, status = 400, extra: object = {}) => res.status(status).json({ error: m, ...extra });

const runSchema = z.object({
  engine: z.enum(['local', 'api']),
  providerId: z.string().nullish(),
  approvedProviders: z.array(z.string()).max(20).default([]),
  localModel: z.enum(WHISPER_MODELS).default('base'),
  language: z.string().trim().regex(/^[a-z]{2,3}$/, 'รหัสภาษาต้องเป็นตัวอักษร 2–3 ตัว เช่น th, en').nullish(),
  detectSilence: z.boolean().default(true),
});

async function plan(req: any, res: any) {
  const r = runSchema.safeParse(req.body ?? {});
  if (!r.success) { bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง'); return null; }
  const p = repo.getProject(req.params.id)!;
  if (!p.video) { bad(res, 'โปรเจกต์นี้ยังไม่มีวิดีโอ', 409); return null; }
  if (!p.video.hasAudio) { bad(res, 'วิดีโอนี้ไม่มีแทร็กเสียง', 409); return null; }
  let range; try { range = resolveRange(p); } catch (e: any) { bad(res, e.message); return null; }
  const span = range.end - range.start;
  const chunks = Math.ceil(span / CHUNK_SEC);
  return { body: r.data, range, span, chunks };
}

audioRouter.get('/projects/:id/transcript', loadProject, async (req, res) => {
  const pid = req.params.id;
  const apis = listProviders().filter((p) => p.enabled && p.kind === 'openai_compat').map((p) => ({ id: p.id, name: p.name, tier: p.tier, audioModel: p.audio_model, quota: quotaStatus(p) }));
  const a = tr.getAnalysis(pid);
  res.json({
    segments: tr.listSegs(pid).map(tr.mapSeg),
    analysis: a ? { engine: a.engine, model: a.model, providerName: a.provider_name, language: a.language, rangeStart: a.range_start, rangeEnd: a.range_end, speechCount: a.speech_count, partial: !!a.partial, note: a.note, createdAt: a.created_at } : null,
    engines: { local: { available: await whisperAvailable(), models: WHISPER_MODELS }, api: apis },
  });
});

audioRouter.post('/projects/:id/transcribe/preview', loadProject, async (req, res) => {
  const x = await plan(req, res); if (!x) return;
  const out: Record<string, unknown> = { rangeStart: x.range.start, rangeEnd: x.range.end, seconds: x.span };
  if (x.body.engine === 'api') {
    const c = asrCandidates(x.body.providerId, x.body.approvedProviders);
    out.requests = x.chunks;
    out.provider = c.list[0] ? { id: c.list[0].id, name: c.list[0].name, tier: c.list[0].tier, audioModel: c.list[0].audio_model, quota: quotaStatus(c.list[0]) } : null;
    out.reasons = c.reasons;
  } else {
    out.local = { available: await whisperAvailable(), model: x.body.localModel };
    out.note = 'การถอดเสียงในเครื่องไม่เรียก API ใช้ CPU ของเซิร์ฟเวอร์ — ครั้งแรกต้องดาวน์โหลดโมเดล Whisper จาก Hugging Face';
  }
  res.json(out);
});

audioRouter.post('/projects/:id/transcribe', loadProject, async (req, res) => {
  const x = await plan(req, res); if (!x) return;
  const b = x.body;
  if (b.engine === 'local' && !(await whisperAvailable())) return bad(res, 'ยังไม่ได้ติดตั้ง faster-whisper บนเซิร์ฟเวอร์ (pip install faster-whisper) หรือเลือกถอดเสียงผ่าน API', 409, { code: 'no_engine' });
  if (b.engine === 'api') {
    const c = asrCandidates(b.providerId, b.approvedProviders);
    if (!c.list.length) {
      const needs = listProviders().filter((p) => p.enabled && p.tier === 'paid' && p.kind === 'openai_compat' && p.audio_model && !b.approvedProviders.includes(p.id));
      return bad(res, 'ไม่มี Provider ที่ใช้ถอดเสียงได้: ' + (c.reasons.join('; ') || 'ยังไม่ได้ตั้งค่า (ตั้ง “โมเดลถอดเสียง” ใน API Settings)'), 409,
        { code: needs.length ? 'needs_approval' : 'no_provider', needsApproval: needs.map((p) => ({ id: p.id, name: p.name, model: p.audio_model })) });
    }
  }
  const params: TranscribeParams = { engine: b.engine, providerId: b.providerId ?? null, approvedProviders: b.approvedProviders, localModel: b.localModel, language: b.language ?? null, rangeStart: x.range.start, rangeEnd: x.range.end, detectSilence: b.detectSilence };
  try { res.status(202).json({ job: q.mapJob(q.enqueue(req.params.id, 'transcribe', params)) }); }
  catch (e: any) { bad(res, e.message, e instanceof q.ActiveJobError ? 409 : 500); }
});

const segBody = z.object({
  start: z.number().min(0), end: z.number().min(0), kind: z.enum(tr.KINDS),
  speaker: z.string().trim().max(60).nullish(), text: z.string().max(4000).optional(), emotion: z.string().trim().max(60).nullish(),
});
const dur = (id: string) => repo.getProject(id)!.video?.duration ?? 0;
const wrap = (fn: () => unknown, res: any, status = 200) => { try { res.status(status).json(fn()); } catch (e: any) { if (e instanceof tr.TrError) bad(res, e.message, e.status); else throw e; } };

audioRouter.post('/projects/:id/transcript', loadProject, (req, res) => {
  const r = segBody.safeParse(req.body); if (!r.success) return bad(res, r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง');
  wrap(() => ({ segment: tr.mapSeg(tr.createSeg(req.params.id, dur(req.params.id), r.data)) }), res, 201);
});
audioRouter.patch('/projects/:id/transcript/:sid', loadProject, (req, res) => {
  const r = segBody.partial().safeParse(req.body); const sid = Number(req.params.sid);
  if (!r.success || !Number.isInteger(sid)) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  wrap(() => ({ segment: tr.mapSeg(tr.updateSeg(req.params.id, sid, dur(req.params.id), r.data)) }), res);
});
audioRouter.delete('/projects/:id/transcript/:sid', loadProject, (req, res) => {
  const sid = Number(req.params.sid);
  if (!Number.isInteger(sid) || !tr.deleteSeg(req.params.id, sid)) return bad(res, 'ไม่พบรายการ', 404);
  res.status(204).end();
});
audioRouter.post('/projects/:id/transcript/apply-scenes', loadProject, (req, res) => {
  res.json(tr.applyToScenes(req.params.id));
});
