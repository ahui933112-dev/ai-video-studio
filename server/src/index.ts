import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config, ensureDirs, paths } from './config.js';
ensureDirs();
const { migrate } = await import('./db.js');
migrate();
const { projectsRouter } = await import('./routes/projects.js');
const { videoRouter } = await import('./routes/video.js');
const { jobsRouter } = await import('./routes/jobs.js');
const { framesRouter } = await import('./routes/frames.js');
const { scenesRouter } = await import('./routes/scenes.js');
const { aiRouter } = await import('./routes/ai.js');
const { entitiesRouter } = await import('./routes/entities.js');
const { audioRouter } = await import('./routes/audio.js');
const { promptsRouter } = await import('./routes/prompts.js');
const { checkerRouter } = await import('./routes/checker.js');
const { exportRouter } = await import('./routes/exportRoutes.js');
const { timelineRouter } = await import('./routes/timeline.js');
const { authRouter } = await import('./routes/auth.js');
const { authenticate, sameOriginGuard } = await import('./auth/auth.js');
const { toolsAvailable } = await import('./media.js');

// เคลียร์ไฟล์อัปโหลดค้างที่เกิดจากเซิร์ฟเวอร์ล่มระหว่างอัปโหลด (> 1 ชม.)
for (const f of fs.readdirSync(paths.tmp())) {
  const p = path.join(paths.tmp(), f);
  if (Date.now() - fs.statSync(p).mtimeMs > 3600_000) fs.rmSync(p, { force: true });
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-site' },
  // SPA ที่ build แล้วไม่มี inline script; รูป/วิดีโอมาจาก origin เดียวกัน (blob: สำหรับตัวอย่างไฟล์)
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'"], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"], upgradeInsecureRequests: null } },
  hsts: process.env.NODE_ENV === 'production',
}));
app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: '1mb' }));
app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60_000,
    limit: 1500,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'คำขอมากเกินไป กรุณารอสักครู่' },
  }),
);

app.get('/api/health', async (_req, res) => {
  const tools = await toolsAvailable();
  res.json({
    ok: true,
    tools,
    limits: {
      maxUploadBytes: config.maxUploadBytes,
      formats: config.allowedExt,
    },
  });
});
app.use('/api', sameOriginGuard);
app.use('/api', authRouter);
app.use('/api', authenticate);   // ต่อจากนี้ทุก endpoint ต้องล็อกอิน (ยกเว้น /api/health และ /api/auth/*)
app.use('/api', projectsRouter);
app.use('/api', videoRouter);
app.use('/api', jobsRouter);
app.use('/api', framesRouter);
app.use('/api', scenesRouter);
app.use('/api', aiRouter);
app.use('/api', entitiesRouter);
app.use('/api', audioRouter);
app.use('/api', promptsRouter);
app.use('/api', checkerRouter);
app.use('/api', exportRouter);
app.use('/api', timelineRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'ไม่พบ endpoint' }));

if (fs.existsSync(config.webDist)) {
  app.use(express.static(config.webDist));
  app.get('*', (_req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('unhandled:', err?.message);
  if (!res.headersSent) res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
});

app.listen(config.port, () => console.log(`API listening on :${config.port} (data: ${config.dataDir})`));

// Worker เป็น process แยกจาก Web API (ตั้ง WORKER_MODE=external เพื่อรันแยกบนเครื่อง/เซิร์ฟเวอร์อื่น)
if (process.env.WORKER_MODE !== 'external') {
  const ext = path.extname(fileURLToPath(import.meta.url));
  const workerFile = fileURLToPath(new URL(`./worker${ext}`, import.meta.url));
  let child: ChildProcess | null = null;
  let quitting = false;
  const start = () => {
    child = spawn(process.execPath, [...process.execArgv, workerFile], { stdio: 'inherit', env: process.env });
    child.on('exit', (code) => { if (!quitting) { console.error(`[api] worker exited (${code}), restarting in 2s`); setTimeout(start, 2000); } });
  };
  start();
  const quit = () => { quitting = true; child?.kill('SIGTERM'); process.exit(0); };
  process.on('SIGINT', quit); process.on('SIGTERM', quit); process.on('exit', () => child?.kill('SIGTERM'));
}
