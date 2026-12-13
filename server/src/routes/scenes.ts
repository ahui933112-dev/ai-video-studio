import { Router } from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import * as sr from '../scenesRepo.js';
import { hasManualScenes, type SceneParams } from '../jobs/scenes.js';
import { pythonSceneDetectAvailable } from '../media.js';
import { resolveRange } from './frames.js';
import { loadProject } from './projects.js';

export const scenesRouter = Router();
const run = promisify(execFile);

const detectSchema = z.object({
  method: z.enum(['pyscenedetect', 'ffmpeg']).optional(),
  detector: z.enum(['content', 'adaptive']).optional(),
  threshold: z.coerce.number().min(0.05).max(100).optional(),
  minSceneLen: z.coerce.number().min(0.1).max(60).default(0.5),
  replace: z.boolean().default(false),
});

scenesRouter.post('/projects/:id/detect-scenes', loadProject, async (req, res) => {
  const r = detectSchema.safeParse(req.body ?? {});
  if (!r.success) return res.status(400).json({ error: r.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง' });
  const p = repo.getProject(req.params.id)!;
  if (!p.video) return res.status(409).json({ error: 'โปรเจกต์นี้ยังไม่มีวิดีโอ' });
  const py = await pythonSceneDetectAvailable();
  const method = r.data.method ?? (py ? 'pyscenedetect' : 'ffmpeg');
  if (method === 'pyscenedetect' && !py) return res.status(409).json({ error: 'ไม่พบ PySceneDetect บนเซิร์ฟเวอร์ (pip install scenedetect opencv-python) เลือกวิธี FFmpeg แทนได้' });
  if (sr.listScenes(p.id).length && hasManualScenes(p.id) && !r.data.replace) {
    return res.status(409).json({ error: 'มี Scene ที่คุณแก้ไขเองอยู่ การตรวจจับใหม่จะเขียนทับทั้งหมด กรุณายืนยันการแทนที่', needsConfirm: true });
  }
  let range;
  try { range = resolveRange(p); } catch (e: any) { return res.status(400).json({ error: e.message }); }
  const thr = r.data.threshold ?? (method === 'ffmpeg' ? 0.3 : r.data.detector === 'adaptive' ? 3 : 27);
  if (method === 'ffmpeg' && thr > 1) return res.status(400).json({ error: 'threshold ของ FFmpeg ต้องอยู่ระหว่าง 0.05–0.95' });
  const params: SceneParams = { method, detector: r.data.detector, threshold: thr, minSceneLen: r.data.minSceneLen, rangeStart: range.start, rangeEnd: range.end, replace: r.data.replace };
  try { res.status(202).json({ job: q.mapJob(q.enqueue(p.id, 'detect_scenes', params)) }); }
  catch (e: any) { res.status(e instanceof q.ActiveJobError ? 409 : 500).json({ error: e.message }); }
});

scenesRouter.get('/projects/:id/scenes', loadProject, (req, res) => {
  res.json({ scenes: sr.listScenes(req.params.id).map(sr.mapScene) });
});

const guard = (fn: (req: any, res: any) => void) => (req: any, res: any) => {
  try { fn(req, res); } catch (e: any) {
    if (e instanceof sr.SceneError) return res.status(e.status).json({ error: e.message });
    console.error('scene op failed', e?.message); res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
  }
};
const out = (req: any, res: any) => res.json({ scenes: sr.listScenes(req.params.id).map(sr.mapScene) });

scenesRouter.post('/projects/:id/scenes/init', loadProject, guard((req, res) => {
  const p = repo.getProject(req.params.id)!;
  if (!p.video) throw new sr.SceneError('โปรเจกต์นี้ยังไม่มีวิดีโอ', 409);
  const { start, end } = resolveRange(p);
  sr.initScene(p.id, start, end); out(req, res);
}));

scenesRouter.post('/projects/:id/scenes/split', loadProject, guard((req, res) => {
  const r = z.object({ time: z.number().min(0) }).safeParse(req.body);
  if (!r.success) throw new sr.SceneError('เวลาไม่ถูกต้อง');
  sr.splitScene(req.params.id, r.data.time); out(req, res);
}));

const patchSchema = z.object({
  start: z.number().min(0).optional(), end: z.number().min(0).optional(),
  transition: z.string().trim().min(1).max(40).optional(),
  data: z.record(z.unknown()).optional(),
});
scenesRouter.patch('/projects/:id/scenes/:sid', loadProject, guard((req, res) => {
  const r = patchSchema.safeParse(req.body);
  if (!r.success) throw new sr.SceneError('ข้อมูลไม่ถูกต้อง');
  if (JSON.stringify(r.data.data ?? {}).length > 60_000) throw new sr.SceneError('ข้อมูลยาวเกินไป');
  sr.updateScene(req.params.id, req.params.sid, r.data); out(req, res);
}));
scenesRouter.post('/projects/:id/scenes/:sid/merge-next', loadProject, guard((req, res) => { sr.mergeWithNext(req.params.id, req.params.sid); out(req, res); }));
scenesRouter.delete('/projects/:id/scenes/:sid', loadProject, guard((req, res) => { sr.deleteScene(req.params.id, req.params.sid); out(req, res); }));

scenesRouter.get('/projects/:id/scenes/:sid/thumb', loadProject, async (req, res) => {
  const s = repo.ID_RE.test(req.params.sid) ? sr.getScene(req.params.id, req.params.sid) : undefined;
  const f = repo.getVideoFiles(req.params.id);
  if (!s || !f) return res.status(404).json({ error: 'ไม่พบ Scene' });
  const mid = (s.start_ts + s.end_ts) / 2;
  const dir = path.join(paths.project(req.params.id), 'scene_thumbs');
  const file = path.join(dir, `${s.id}_${Math.round(mid * 1000)}.jpg`);
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(dir, { recursive: true });
      for (const old of fs.readdirSync(dir)) if (old.startsWith(s.id + '_')) fs.rmSync(path.join(dir, old), { force: true });
      await run(config.ffmpegBin, ['-v', 'error', '-y', '-ss', String(mid), '-i', path.join(paths.project(req.params.id), f.stored_name), '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', file], { timeout: 30000 });
    }
    res.sendFile(file, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=60' } });
  } catch { res.status(500).json({ error: 'สร้างภาพตัวอย่างไม่สำเร็จ' }); }
});
