import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db.js';
import { config } from '../config.js';
import { runAs } from '../context.js';
import { newId, now } from '../repo.js';

export const COOKIE = 'sid';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// ---------- รหัสผ่าน: scrypt + salt ต่อผู้ใช้ ----------
const N = 16384, R = 8, Pp = 1, KEYLEN = 64;
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, KEYLEN, { N, r: R, p: Pp });
  return `scrypt$${N}$${R}$${Pp}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string | null): boolean {
  // ผู้ใช้ไม่มีอยู่ก็ทำ scrypt เท่ากัน เพื่อไม่ให้เวลาตอบสนองบอกว่ามีอีเมลนี้หรือไม่
  const parts = (stored ?? DUMMY).split('$');
  const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const calc = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), KEYLEN, { N: +n, r: +r, p: +p });
  const ok = crypto.timingSafeEqual(calc, Buffer.from(hash, 'base64'));
  return stored !== null && ok;
}
const DUMMY = hashPassword('dummy-password-for-timing');

export function validateEmail(e: unknown): string | null {
  if (typeof e !== 'string') return null;
  const v = e.trim().toLowerCase();
  return v.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null;
}
export function passwordProblem(pw: unknown, email?: string): string | null {
  if (typeof pw !== 'string') return 'ต้องระบุรหัสผ่าน';
  if (pw.length < 8) return 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร';
  if (pw.length > 128) return 'รหัสผ่านยาวเกิน 128 ตัวอักษร';
  if (email && pw.toLowerCase() === email) return 'รหัสผ่านต้องไม่เหมือนอีเมล';
  return null;
}

export interface User { id: string; email: string }
export const userByEmail = (email: string) => db.prepare('SELECT * FROM users WHERE email = ?').get(email) as any | undefined;
export const userById = (id: string) => db.prepare('SELECT id, email FROM users WHERE id = ?').get(id) as User | undefined;
export function createUser(email: string, pw: string): User {
  const id = newId();
  db.prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?,?,?,?)').run(id, email, hashPassword(pw), now());
  return { id, email };
}

// ---------- เซสชัน: เก็บเฉพาะ hash ของโทเค็น ----------
export function createSession(userId: string, ua: string | undefined) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date(t).toISOString());
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?,?,?,?,?)')
    .run(sha(token), userId, new Date(t).toISOString(), new Date(t + config.sessionDays * 86400_000).toISOString(), (ua ?? '').slice(0, 200));
  return token;
}
export const destroySession = (token: string) => db.prepare('DELETE FROM sessions WHERE id = ?').run(sha(token));
export const destroyOtherSessions = (userId: string, keepToken: string) => db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, sha(keepToken));
export function cookieOf(req: Request): string | null {
  const m = /(?:^|;\s*)sid=([A-Za-z0-9_-]{20,64})/.exec(req.headers.cookie ?? '');
  return m ? m[1]! : null;
}
export function userFromRequest(req: Request): User | undefined {
  const tok = cookieOf(req); if (!tok) return undefined;
  const r = db.prepare('SELECT u.id, u.email, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?').get(sha(tok)) as any;
  if (!r || r.expires_at < now()) return undefined;
  return { id: r.id, email: r.email };
}
export function setCookie(req: Request, res: Response, token: string) {
  const secure = config.cookieSecure ?? req.secure;
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: config.sessionDays * 86400_000 });
}
export const clearCookie = (req: Request, res: Response) => res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure ?? req.secure, path: '/' });

// ---------- middleware ----------
/** ตั้งบริบทผู้ใช้ให้ทุกคำขอที่ตามมา; ไม่ล็อกอิน = 401 (ยกเว้นโหมด AUTH_DISABLED) */
export function authenticate(req: Request, res: Response, next: NextFunction) {
  if (config.authDisabled) return runAs('local', () => next());
  const u = userFromRequest(req);
  if (!u) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ', code: 'auth_required' });
  (req as any).user = u;
  runAs(u.id, () => next());
}

/** multer เรียก callback นอกบริบท AsyncLocalStorage — ต้องผูกบริบทผู้ใช้กลับก่อนไปต่อ */
export function rebind(req: Request, next: NextFunction) {
  const u = (req as any).user as { id: string } | undefined;
  if (u) return runAs(u.id, () => next());
  if (config.authDisabled) return runAs('local', () => next());
  return next(new Error('ไม่มีบริบทผู้ใช้'));
}

/** กัน CSRF เพิ่มจาก SameSite=Lax: คำขอเปลี่ยนข้อมูลที่มี Origin ต้องมาจากโฮสต์เดียวกันหรือ origin ที่อนุญาต */
export function sameOriginGuard(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const o = req.headers.origin;
  if (!o) return next();
  let host = ''; try { host = new URL(o).host; } catch { return res.status(403).json({ error: 'Origin ไม่ถูกต้อง' }); }
  if (host === req.get('host') || config.corsOrigins.includes(o)) return next();
  res.status(403).json({ error: 'คำขอข้ามเว็บไซต์ถูกปฏิเสธ' });
}
