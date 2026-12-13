import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { rebind } from '../auth/auth.js';
import rateLimit from 'express-rate-limit';
import { fileTypeFromFile } from 'file-type';
import fs from 'node:fs';
import path from 'node:path';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import { probeVideo, makePoster } from '../media.js';
import { loadProject } from './projects.js';

export const videoRouter = Router();

const uploadLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'อัปโหลดบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, paths.tmp()),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const name = `${repo.newId()}${ext}.part`;
      (_req as any).tmpPath = path.join(paths.tmp(), name); // จำไว้เพื่อลบเมื่อผู้ใช้ยกเลิกกลางทาง
      cb(null, name);
    },
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!(config.allowedExt as readonly string[]).includes(ext)) {
      return cb(new Error('UNSUPPORTED_EXT'));
    }
    cb(null, true);
  },
}).single('video');

const extToMimes: Record<string, string[]> = {
  '.mp4': ['video/mp4', 'video/x-m4v', 'video/quicktime'],
  '.mov': ['video/quicktime', 'video/mp4', 'video/x-m4v'],
  '.webm': ['video/webm'],
};

const rm = (f?: string) => f && fs.rmSync(f, { force: true });

function runUpload(req: Request, res: Response, next: NextFunction) {
  // ลบไฟล์ชั่วคราวเมื่อผู้ใช้ยกเลิก/การเชื่อมต่อหลุดก่อนตอบกลับ
  res.on('close', () => {
    // req.complete=false หมายถึงอัปโหลดยังไม่ครบแต่การเชื่อมต่อปิดแล้ว (ผู้ใช้ยกเลิก/เครือข่ายหลุด)
    if (!req.complete) {
      const p = (req as any).tmpPath as string | undefined;
      rm(p);
      setTimeout(() => rm(p), 2000); // กันกรณี write stream ปิดช้ากว่าและสร้างไฟล์ซ้ำ
    }
  });
  upload(req, res, (err: any) => {
    if (!err) return rebind(req, next);
    rm(err.file?.path);
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `ไฟล์ใหญ่เกินกำหนด (สูงสุด ${Math.round(config.maxUploadBytes / 1048576)} MB)` });
    }
    if (err.message === 'UNSUPPORTED_EXT') {
      return res.status(415).json({ error: 'รองรับเฉพาะไฟล์ MP4, MOV และ WEBM เท่านั้น' });
    }
    if (err instanceof multer.MulterError) return res.status(400).json({ error: 'คำขออัปโหลดไม่ถูกต้อง' });
    return res.status(400).json({ error: 'อัปโหลดไม่สำเร็จ หรือถูกยกเลิก' });
  });
}

videoRouter.post('/projects/:id/video', loadProject, uploadLimiter, runUpload, async (req, res) => {
  const file = req.file;
  const projectId = req.params.id;
  const project = repo.getProject(projectId)!;
  if (!file) return res.status(400).json({ error: 'ไม่พบไฟล์ในคำขอ (ฟิลด์ video)' });

  const fail = (status: number, msg: string, detail?: string) => {
    rm(file.path);
    repo.logEvent(projectId, project.name, 'upload', 'error', detail ? `${msg} (${detail})` : msg);
    return res.status(status).json({ error: msg });
  };

  try {
    if (project.video) {
      return fail(409, 'โปรเจกต์นี้มีวิดีโอแล้ว กรุณาลบวิดีโอเดิมก่อนอัปโหลดใหม่');
    }
    const ext = path.extname(file.originalname).toLowerCase();

    // ตรวจชนิดไฟล์จาก magic bytes ไม่เชื่อ Content-Type/นามสกุลที่ client ส่งมา
    const ft = await fileTypeFromFile(file.path);
    const okMimes = extToMimes[ext] ?? [];
    if (!ft || !okMimes.includes(ft.mime)) {
      return fail(415, 'เนื้อหาไฟล์ไม่ตรงกับชนิดวิดีโอที่รองรับ (MP4/MOV/WEBM)', ft?.mime ?? 'unknown');
    }

    let meta;
    try {
      meta = await probeVideo(file.path);
    } catch (e: any) {
      return fail(422, `อ่านข้อมูลวิดีโอไม่ได้: ${e.message?.split('\n')[0] ?? 'ไฟล์อาจเสียหาย'}`);
    }

    const dir = paths.project(projectId);
    fs.mkdirSync(dir, { recursive: true });
    const storedName = `source${ext}`;
    const dest = path.join(dir, storedName);
    fs.renameSync(file.path, dest);

    let posterName: string | null = 'poster.jpg';
    try {
      await makePoster(dest, path.join(dir, posterName), meta.duration);
    } catch {
      posterName = null; // ภาพ poster ไม่ใช่สิ่งจำเป็น ไม่ทำให้การอัปโหลดล้มเหลว
    }

    repo.saveVideo(
      projectId,
      { originalName: path.basename(file.originalname).slice(0, 255), storedName, posterName, mime: ft.mime, sizeBytes: file.size },
      meta,
    );
    repo.logEvent(
      projectId,
      project.name,
      'upload',
      'success',
      `อัปโหลด ${file.originalname} (${meta.displayWidth}×${meta.displayHeight}, ${meta.duration.toFixed(1)} วินาที)`,
    );
    res.status(201).json({ project: repo.getProject(projectId) });
  } catch (e: any) {
    console.error('upload failed:', e?.message);
    rm(file.path);
    repo.logEvent(projectId, project.name, 'upload', 'error', 'เกิดข้อผิดพลาดภายในระหว่างประมวลผลไฟล์');
    if (!res.headersSent) res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในระหว่างประมวลผลไฟล์' });
  }
});

videoRouter.get('/projects/:id/video/file', loadProject, (req, res) => {
  const f = repo.getVideoFiles(req.params.id);
  if (!f) return res.status(404).json({ error: 'ยังไม่มีวิดีโอในโปรเจกต์นี้' });
  const abs = path.join(paths.project(req.params.id), f.stored_name);
  if (req.query.download === '1') return res.download(abs, f.original_name);
  res.sendFile(abs, { headers: { 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff' } }); // รองรับ Range
});

videoRouter.get('/projects/:id/video/poster', loadProject, (req, res) => {
  const f = repo.getVideoFiles(req.params.id);
  if (!f?.poster_name) return res.status(404).json({ error: 'ไม่มีภาพตัวอย่าง' });
  res.sendFile(path.join(paths.project(req.params.id), f.poster_name), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
  });
});

videoRouter.delete('/projects/:id/video', loadProject, (req, res) => {
  const p = repo.getProject(req.params.id)!;
  if (!repo.removeVideo(req.params.id)) return res.status(404).json({ error: 'ยังไม่มีวิดีโอในโปรเจกต์นี้' });
  repo.logEvent(p.id, p.name, 'upload', 'success', 'ลบวิดีโอที่อัปโหลด');
  res.status(204).end();
});
