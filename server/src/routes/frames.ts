import { Router } from 'express';
import { ZipArchive } from 'archiver';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { db } from '../db.js';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import { estimateFrames, framesDir, pad, type ExtractParams } from '../jobs/extract.js';
import { loadProject } from './projects.js';

export const framesRouter = Router();

const extractSchema = z.object({
  mode: z.enum(['interval', 'keyframes', 'scenes', 'all']),
  interval: z.coerce.number().min(0.04).max(3600).optional(),
  threshold: z.coerce.number().min(0.05).max(0.95).optional(),
  maxFrames: z.coerce.number().int().min(1).max(20000).default(2000),
  rangeStart: z.coerce.number().min(0).optional(),
  rangeEnd: z.coerce.number().min(0).optional(),
}).refine((v) => v.mode !== 'interval' || v.interval !== undefined, { message: 'ต้องระบุช่วงเวลา (interval) สำหรับโหมดนี้' });

export function resolveRange(p: NonNullable<ReturnType<typeof repo.getProject>>, rs?: number, re?: number) {
  const dur = p.video!.duration;
  const start = rs ?? p.analysisStart ?? 0;
  const end = Math.min(re ?? p.analysisEnd ?? dur, dur);
  if (!(end > start)) throw new Error('ช่วงเวลาที่เลือกไม่ถูกต้อง (จุดจบต้องมากกว่าจุดเริ่ม)');
  return { start, end };
}

function parse(req: any, res: any, src: any) {
  const r = extractSchema.safeParse(src);
  if (!r.success) { res.status(400).json({ error: r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง' }); return null; }
  const p = repo.getProject(req.params.id)!;
  if (!p.video) { res.status(409).json({ error: 'โปรเจกต์นี้ยังไม่มีวิดีโอ' }); return null; }
  try {
    const { start, end } = resolveRange(p, r.data.rangeStart, r.data.rangeEnd);
    return { d: r.data, p, start, end };
  } catch (e: any) { res.status(400).json({ error: e.message }); return null; }
}

framesRouter.get('/projects/:id/extract-preview', loadProject, (req, res) => {
  const x = parse(req, res, req.query); if (!x) return;
  const est = estimateFrames({ mode: x.d.mode, interval: x.d.interval, rangeStart: x.start, rangeEnd: x.end }, x.p.video!.fps);
  res.json({
    rangeStart: x.start, rangeEnd: x.end, estimatedFrames: est?.count ?? null, exact: est?.exact ?? false,
    maxFrames: x.d.maxFrames, exceedsMax: est?.count != null && est.count > x.d.maxFrames,
  });
});

framesRouter.post('/projects/:id/extract', loadProject, (req, res) => {
  const x = parse(req, res, req.body); if (!x) return;
  const params: ExtractParams = {
    mode: x.d.mode, interval: x.d.interval, threshold: x.d.threshold ?? 0.3,
    maxFrames: x.d.maxFrames, rangeStart: x.start, rangeEnd: x.end,
  };
  try { res.status(202).json({ job: q.mapJob(q.enqueue(req.params.id, 'extract_frames', params)) }); }
  catch (e: any) { res.status(e instanceof q.ActiveJobError ? 409 : 500).json({ error: e.message }); }
});

framesRouter.get('/projects/:id/frames', loadProject, (req, res) => {
  const pid = req.params.id;
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 120));
  let offset = Math.max(0, Number(req.query.offset) || 0);
  const total = (db.prepare('SELECT COUNT(*) AS c FROM frames WHERE project_id = ?').get(pid) as any).c as number;
  if (req.query.near !== undefined) {
    const t = Number(req.query.near);
    if (!Number.isFinite(t)) return res.status(400).json({ error: 'เวลาไม่ถูกต้อง' });
    const before = (db.prepare('SELECT COUNT(*) AS c FROM frames WHERE project_id = ? AND ts < ?').get(pid, t) as any).c as number;
    offset = Math.floor(Math.max(0, Math.min(before, total - 1)) / limit) * limit;
  }
  const frames = (db.prepare('SELECT idx, ts, width, height FROM frames WHERE project_id = ? ORDER BY idx LIMIT ? OFFSET ?').all(pid, limit, offset) as any[])
    .map((f) => ({ idx: f.idx, ts: f.ts, width: f.width, height: f.height }));
  const fs0 = db.prepare('SELECT mode, params, range_start, range_end, count, created_at FROM frame_set WHERE project_id = ?').get(pid) as any;
  res.json({
    total, offset, limit, frames,
    frameSet: fs0 ? { mode: fs0.mode, params: JSON.parse(fs0.params), rangeStart: fs0.range_start, rangeEnd: fs0.range_end, count: fs0.count, createdAt: fs0.created_at } : null,
  });
});

function frameFile(pid: string, idxStr: string, kind: 'full' | 'thumb'): string | null {
  const idx = Number(idxStr);
  if (!Number.isInteger(idx) || idx < 1) return null;
  const f = path.join(framesDir(pid), kind, `${pad(idx)}.jpg`);
  return fs.existsSync(f) ? f : null;
}

for (const kind of ['full', 'thumb'] as const) {
  framesRouter.get(`/projects/:id/frames/:idx/${kind === 'full' ? 'image' : 'thumb'}`, loadProject, (req, res) => {
    const f = frameFile(req.params.id, req.params.idx, kind);
    if (!f) return res.status(404).json({ error: 'ไม่พบเฟรม' });
    const dl = req.query.download === '1';
    if (dl) {
      const row = db.prepare('SELECT ts FROM frames WHERE project_id = ? AND idx = ?').get(req.params.id, Number(req.params.idx)) as any;
      return res.download(f, `frame_${pad(Number(req.params.idx))}_${(row?.ts ?? 0).toFixed(2)}s.jpg`);
    }
    res.sendFile(f, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } });
  });
}

framesRouter.post('/projects/:id/frames/zip', loadProject, (req, res) => {
  const r = z.object({ idxs: z.array(z.number().int().min(1)).min(1).max(500) }).safeParse(req.body);
  if (!r.success) return res.status(400).json({ error: 'เลือกเฟรมได้ 1–500 เฟรมต่อครั้ง' });
  const pid = req.params.id;
  const rows = db.prepare(`SELECT idx, ts FROM frames WHERE project_id = ? AND idx IN (${r.data.idxs.map(() => '?').join(',')}) ORDER BY idx`).all(pid, ...r.data.idxs) as any[];
  if (!rows.length) return res.status(404).json({ error: 'ไม่พบเฟรมที่เลือก' });
  res.attachment('frames.zip');
  const zip = new ZipArchive({ zlib: { level: 1 } });
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  for (const f of rows) {
    const file = frameFile(pid, String(f.idx), 'full');
    if (file) zip.file(file, { name: `frame_${pad(f.idx)}_${f.ts.toFixed(2)}s.jpg` });
  }
  zip.finalize();
});

framesRouter.delete('/projects/:id/frames', loadProject, (req, res) => {
  db.prepare('DELETE FROM frames WHERE project_id = ?').run(req.params.id);
  db.prepare('DELETE FROM frame_set WHERE project_id = ?').run(req.params.id);
  fs.rmSync(framesDir(req.params.id), { recursive: true, force: true });
  res.status(204).end();
});
