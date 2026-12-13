import path from 'node:path';
import fs from 'node:fs';

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export const config = {
  port: num(process.env.PORT, 8787),
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data')),
  maxUploadBytes: num(process.env.MAX_UPLOAD_MB, 2048) * 1024 * 1024,
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  ffmpegBin: process.env.FFMPEG_PATH ?? 'ffmpeg',
  ffprobeBin: process.env.FFPROBE_PATH ?? 'ffprobe',
  pythonBin: process.env.PYTHON_PATH ?? 'python3',
  /** เพดานเวลาของงานเบื้องหลัง ตามความยาก (ชั่วโมง) — ปรับได้ด้วย env; JOB_TIME_LIMIT_OVERRIDE_SEC ใช้ทดสอบเท่านั้น */
  jobLimitHours: { normal: num(process.env.JOB_LIMIT_NORMAL_H, 4), hard: num(process.env.JOB_LIMIT_HARD_H, 10), extreme: num(process.env.JOB_LIMIT_EXTREME_H, 24) },
  jobLimitOverrideSec: process.env.JOB_TIME_LIMIT_OVERRIDE_SEC ? num(process.env.JOB_TIME_LIMIT_OVERRIDE_SEC, 0) || null : null,
  /** AUTH_DISABLED=1: โหมดผู้ใช้เดียวบนเครื่อง ไม่ต้องล็อกอิน (อย่าเปิดบนอินเทอร์เน็ต) */
  authDisabled: process.env.AUTH_DISABLED === '1',
  registrationOpen: process.env.REGISTRATION_OPEN !== '0',
  authRateLimit: num(process.env.AUTH_RATE_LIMIT, 20),
  sessionDays: num(process.env.SESSION_DAYS, 14),
  /** COOKIE_SECURE=1 บังคับ Secure; ไม่ตั้ง = Secure เมื่อคำขอมาทาง HTTPS (รวมหลัง proxy ที่ส่ง X-Forwarded-Proto) */
  cookieSecure: process.env.COOKIE_SECURE === '1' ? true : process.env.COOKIE_SECURE === '0' ? false : null,
  allowedExt: ['.mp4', '.mov', '.webm'] as const,
  allowedMime: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'] as const,
  webDist: path.resolve(process.env.WEB_DIST ?? path.join(process.cwd(), '..', 'web', 'dist')),
};

export const paths = {
  models: () => path.join(config.dataDir, 'models'),
  tmp: () => path.join(config.dataDir, 'tmp'),
  project: (id: string) => path.join(config.dataDir, 'projects', id),
  db: () => path.join(config.dataDir, 'studio.db'),
};

export function ensureDirs() {
  fs.mkdirSync(paths.tmp(), { recursive: true });
  fs.mkdirSync(path.join(config.dataDir, 'projects'), { recursive: true });
}
