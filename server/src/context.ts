// บริบทผู้ใช้ต่อคำขอ/ต่องาน (AsyncLocalStorage) — ทุกฟังก์ชันที่เข้าถึงข้อมูลผู้ใช้อ่านรหัสผู้ใช้จากที่นี่ที่เดียว
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

const als = new AsyncLocalStorage<{ userId: string }>();
export const runAs = <T>(userId: string, fn: () => T): T => als.run({ userId }, fn);
/** โหมด AUTH_DISABLED=1 (ใช้คนเดียวบนเครื่อง) ใช้ผู้ใช้ 'local'; โหมดบัญชีผู้ใช้ถ้าไม่มีบริบทจะ throw เพื่อไม่ให้ข้อมูลหลุดข้ามผู้ใช้โดยเงียบ ๆ */
export function uid(): string {
  const s = als.getStore();
  if (s) return s.userId;
  if (config.authDisabled) return 'local';
  throw new Error('ไม่มีบริบทผู้ใช้ (ต้องเข้าสู่ระบบ)');
}
