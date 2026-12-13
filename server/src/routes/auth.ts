import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db.js';
import { config } from '../config.js';
import { runAs } from '../context.js';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import * as A from '../auth/auth.js';

export const authRouter = Router();
const bad = (res: any, m: string, s = 400) => res.status(s).json({ error: m });
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: config.authRateLimit, standardHeaders: true, legacyHeaders: false, message: { error: 'ลองเข้าสู่ระบบ/สมัครบ่อยเกินไป กรุณารอ 15 นาที' } });

// ล็อกชั่วคราวต่ออีเมลเมื่อใส่รหัสผ่านผิดซ้ำ (กันเดารหัสผ่านที่กระจาย IP)
const fails = new Map<string, { n: number; until: number }>();
const FAIL_MAX = 6, LOCK_MS = 15 * 60_000;

authRouter.get('/auth/me', (req, res) => {
  if (config.authDisabled) return res.json({ authRequired: false, registrationOpen: false, user: { id: 'local', email: 'local' } });
  res.json({ authRequired: true, registrationOpen: config.registrationOpen, user: A.userFromRequest(req) ?? null });
});

const cred = z.object({ email: z.string().max(254), password: z.string().max(256) });
authRouter.post('/auth/register', limiter, (req, res) => {
  if (config.authDisabled) return bad(res, 'ระบบอยู่ในโหมดผู้ใช้เดียว (AUTH_DISABLED)', 400);
  if (!config.registrationOpen) return bad(res, 'ปิดรับสมัครสมาชิกใหม่', 403);
  const b = cred.safeParse(req.body); const email = b.success ? A.validateEmail(b.data.email) : null;
  if (!b.success || !email) return bad(res, 'อีเมลไม่ถูกต้อง');
  const pp = A.passwordProblem(b.data.password, email); if (pp) return bad(res, pp);
  if (A.userByEmail(email)) return bad(res, 'อีเมลนี้มีบัญชีอยู่แล้ว', 409);
  const u = A.createUser(email, b.data.password);
  A.setCookie(req, res, A.createSession(u.id, req.headers['user-agent']));
  res.status(201).json({ user: u });
});

authRouter.post('/auth/login', limiter, (req, res) => {
  if (config.authDisabled) return bad(res, 'ระบบอยู่ในโหมดผู้ใช้เดียว (AUTH_DISABLED)', 400);
  const b = cred.safeParse(req.body); const email = b.success ? A.validateEmail(b.data.email) : null;
  if (!b.success || !email) return bad(res, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง', 401);
  const f = fails.get(email);
  if (f && f.until > Date.now()) return bad(res, 'ใส่รหัสผ่านผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว กรุณารอ 15 นาที', 429);
  const row = A.userByEmail(email);
  if (!A.verifyPassword(b.data.password, row?.password_hash ?? null)) {
    const n = (f && f.until === 0 ? f.n : 0) + 1;   // ล็อกที่หมดเวลาแล้วเริ่มนับใหม่
    fails.set(email, n >= FAIL_MAX ? { n: 0, until: Date.now() + LOCK_MS } : { n, until: 0 });
    return bad(res, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง', 401);
  }
  fails.delete(email);
  A.setCookie(req, res, A.createSession(row.id, req.headers['user-agent']));
  res.json({ user: { id: row.id, email: row.email } });
});

authRouter.post('/auth/logout', (req, res) => {
  const t = A.cookieOf(req); if (t) A.destroySession(t);
  A.clearCookie(req, res); res.status(204).end();
});

// ----- ต้องล็อกอิน -----
const needUser = (req: any, res: any, next: any) => (config.authDisabled ? bad(res, 'ไม่รองรับในโหมดผู้ใช้เดียว') : req.user ? next() : bad(res, 'กรุณาเข้าสู่ระบบ', 401));
const pwBody = z.object({ current: z.string().max(256), next: z.string().max(256) });
authRouter.post('/auth/password', A.authenticate, needUser, (req: any, res) => {
  const b = pwBody.safeParse(req.body); if (!b.success) return bad(res, 'ข้อมูลไม่ถูกต้อง');
  const row = A.userByEmail(req.user.email);
  if (!A.verifyPassword(b.data.current, row.password_hash)) return bad(res, 'รหัสผ่านปัจจุบันไม่ถูกต้อง', 403);
  const pp = A.passwordProblem(b.data.next, req.user.email); if (pp) return bad(res, pp);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(A.hashPassword(b.data.next), req.user.id);
  A.destroyOtherSessions(req.user.id, A.cookieOf(req)!);   // ออกจากระบบอุปกรณ์อื่นทั้งหมด
  res.json({ ok: true });
});

/** ลบบัญชี = ลบโปรเจกต์ ไฟล์ วิดีโอ ผลวิเคราะห์ API key ประวัติ และเซสชันทั้งหมดของผู้ใช้ */
authRouter.delete('/auth/account', A.authenticate, needUser, (req: any, res) => {
  const b = z.object({ password: z.string().max(256) }).safeParse(req.body); if (!b.success) return bad(res, 'ต้องยืนยันด้วยรหัสผ่าน');
  const row = A.userByEmail(req.user.email);
  if (!A.verifyPassword(b.data.password, row.password_hash)) return bad(res, 'รหัสผ่านไม่ถูกต้อง', 403);
  const uid = req.user.id as string;
  runAs(uid, () => {
    for (const p of repo.listProjects()) {
      for (const j of q.listJobs(p.id)) if (j.status === 'queued' || j.status === 'running') q.requestCancel(j.id);
      repo.deleteProject(p.id);
    }
  });
  for (const t of ['api_providers', 'api_usage', 'ai_cache', 'processing_events']) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(uid);
  db.prepare('DELETE FROM app_settings WHERE substr(key, 1, ?) = ?').run(uid.length + 1, uid + '|');
  db.prepare('DELETE FROM users WHERE id = ?').run(uid);   // sessions ลบตาม cascade
  A.clearCookie(req, res); res.status(204).end();
});
