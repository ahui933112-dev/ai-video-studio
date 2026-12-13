import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { rebind } from '../auth/auth.js';
import rateLimit from 'express-rate-limit';
import { fileTypeFromFile } from 'file-type';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import * as cr from '../checker/repo.js';
import { METHODOLOGY, WEIGHTS } from '../checker/report.js';
import { listScenes } from '../scenesRepo.js';
import { probeVideo } from '../media.js';
import { loadProject } from './projects.js';

export const checkerRouter = Router();
const bad = (res: Response, m: string, status = 400) => res.status(status).json({ error: m });
const rm = (f?: string) => f && fs.rmSync(f, { force: true });

const limiter = rateLimit({ windowMs: 60 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'อัปโหลดบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' } });
const upload = multer({
  storage: multer.diskStorage({
    destination: (_r, _f, cb) => cb(null, paths.tmp()),
    filename: (req, file, cb) => { const n = `${repo.newId()}${path.extname(file.originalname).toLowerCase()}.part`; (req as any).tmpPath = path.join(paths.tmp(), n); cb(null, n); },
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 },
  fileFilter: (_r, file, cb) => { if ((config.allowedExt as readonly string[]).includes(path.extname(file.originalname).toLowerCase())) cb(null, true); else cb(new Error('UNSUPPORTED_EXT')); },
}).single('video');
const okMimes: Record<string, string[]> = { '.mp4': ['video/mp4', 'video/x-m4v', 'video/quicktime'], '.mov': ['video/quicktime', 'video/mp4', 'video/x-m4v'], '.webm': ['video/webm'] };

function runUpload(req: Request, res: Response, next: NextFunction) {
  res.on('close', () => { if (!req.complete) { const p = (req as any).tmpPath; rm(p); setTimeout(() => rm(p), 2000); } });
  upload(req, res, (err: any) => {
    if (!err) return rebind(req, next);
    rm(err.file?.path);
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return bad(res, `ไฟล์ใหญ่เกินกำหนด (สูงสุด ${Math.round(config.maxUploadBytes / 1048576)} MB)`, 413);
    if (err.message === 'UNSUPPORTED_EXT') return bad(res, 'รองรับเฉพาะไฟล์ MP4, MOV และ WEBM เท่านั้น', 415);
    return bad(res, 'อัปโหลดไม่สำเร็จ หรือถูกยกเลิก');
  });
}

checkerRouter.get('/projects/:id/recreations', loadProject, (req, res) => {
  res.json({ recreations: cr.listRecs(req.params.id).map(cr.mapRec), checks: cr.listChecks(req.params.id), methodology: METHODOLOGY, weights: WEIGHTS, max: cr.MAX_RECREATIONS });
});

checkerRouter.post('/projects/:id/recreations', loadProject, limiter, runUpload, async (req, res) => {
  const file = req.file; const pid = req.params.id;
  if (!file) return bad(res, 'ไม่พบไฟล์ในคำขอ (ฟิลด์ video)');
  const fail = (s: number, m: string) => { rm(file.path); return bad(res, m, s); };
  try {
    if (cr.listRecs(pid).length >= cr.MAX_RECREATIONS) return fail(409, `อัปโหลดวิดีโอที่สร้างใหม่ได้สูงสุด ${cr.MAX_RECREATIONS} ไฟล์ต่อโปรเจกต์ กรุณาลบไฟล์เดิมก่อน`);
    const ext = path.extname(file.originalname).toLowerCase();
    const ft = await fileTypeFromFile(file.path);
    if (!ft || !(okMimes[ext] ?? []).includes(ft.mime)) return fail(415, 'เนื้อหาไฟล์ไม่ตรงกับชนิดวิดีโอที่รองรับ (MP4/MOV/WEBM)');
    let meta; try { meta = await probeVideo(file.path); } catch (e: any) { return fail(422, `อ่านข้อมูลวิดีโอไม่ได้: ${e.message?.split('\n')[0] ?? 'ไฟล์อาจเสียหาย'}`); }
    fs.mkdirSync(cr.recDir(pid), { recursive: true });
    const stored = `${repo.newId()}${ext}`;
    fs.renameSync(file.path, path.join(cr.recDir(pid), stored));
    const id = cr.addRec(pid, { originalName: path.basename(file.originalname).slice(0, 255), storedName: stored, mime: ft.mime, sizeBytes: file.size }, meta);
    res.status(201).json({ recreation: cr.mapRec(cr.getRec(pid, id)) });
  } catch (e: any) { console.error('recreation upload failed:', e?.message); rm(file.path); if (!res.headersSent) bad(res, 'เกิดข้อผิดพลาดภายในระหว่างประมวลผลไฟล์', 500); }
});

const recFile = (req: Request, res: Response) => {
  const r = cr.getRec(req.params.id as string, req.params.rid as string);
  if (!r) return bad(res, 'ไม่พบวิดีโอที่สร้างใหม่', 404);
  res.sendFile(path.join(cr.recDir(req.params.id as string), r.stored_name), { headers: { 'Content-Type': r.mime, 'X-Content-Type-Options': 'nosniff' } });
};
checkerRouter.get('/projects/:id/recreations/:rid/file', loadProject, (req, res) => { if (!repo.ID_RE.test(req.params.rid)) return bad(res, 'รหัสไม่ถูกต้อง'); recFile(req, res); });
checkerRouter.delete('/projects/:id/recreations/:rid', loadProject, (req, res) => {
  if (!repo.ID_RE.test(req.params.rid) || !cr.removeRec(req.params.id, req.params.rid)) return bad(res, 'ไม่พบวิดีโอที่สร้างใหม่', 404);
  res.status(204).end();
});

const runBody = z.object({ recreationId: z.string(), samples: z.number().int().min(1).max(9).default(5), offset: z.number().min(-60).max(60).default(0) });
checkerRouter.post('/projects/:id/checks', loadProject, (req, res) => {
  const r = runBody.safeParse(req.body ?? {}); if (!r.success) return bad(res, 'ข้อมูลไม่ถูกต้อง (samples 1–9, offset −60..60 วินาที)');
  const p = repo.getProject(req.params.id)!;
  if (!p.video) return bad(res, 'โปรเจกต์นี้ยังไม่มีวิดีโอต้นฉบับ', 409);
  if (!listScenes(req.params.id).length) return bad(res, 'ยังไม่มี Scene — ตรวจจับ/สร้าง Scene ที่หน้า Scene Analyzer ก่อน', 409);
  if (!repo.ID_RE.test(r.data.recreationId) || !cr.getRec(req.params.id, r.data.recreationId)) return bad(res, 'ไม่พบวิดีโอที่สร้างใหม่ — อัปโหลดก่อน', 404);
  try { res.status(202).json({ job: q.mapJob(q.enqueue(req.params.id, 'compare_recreation', r.data)) }); }
  catch (e: any) { bad(res, e.message, e instanceof q.ActiveJobError ? 409 : 500); }
});
checkerRouter.get('/projects/:id/checks/:cid', loadProject, (req, res) => {
  const c = repo.ID_RE.test(req.params.cid) ? cr.getCheck(req.params.id, req.params.cid) : undefined;
  if (!c) return bad(res, 'ไม่พบผลการเทียบ', 404);
  res.json({ check: c, methodology: METHODOLOGY });
});
checkerRouter.get('/projects/:id/checks/:cid/scene/:idx/image', loadProject, (req, res) => {
  const idx = Number(req.params.idx);
  if (!repo.ID_RE.test(req.params.cid) || !Number.isInteger(idx) || idx < 0 || idx > 9999) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  const f = path.join(cr.checkDir(req.params.id, req.params.cid), `s${idx}.jpg`);
  if (!fs.existsSync(f)) return bad(res, 'ไม่พบภาพเปรียบเทียบ', 404);
  res.sendFile(f, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' } });
});
checkerRouter.delete('/projects/:id/checks/:cid', loadProject, (req, res) => {
  if (!repo.ID_RE.test(req.params.cid) || !cr.removeCheck(req.params.id, req.params.cid)) return bad(res, 'ไม่พบผลการเทียบ', 404);
  res.status(204).end();
});
