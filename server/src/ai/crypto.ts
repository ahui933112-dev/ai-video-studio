import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

// API key ถูกเข้ารหัสในฐานข้อมูล (AES-256-GCM) กุญแจมาจาก SECRETS_KEY หรือไฟล์ data/.secret (สร้างอัตโนมัติ, สิทธิ์ 0600)
let key: Buffer | null = null;
function getKey(): Buffer {
  if (key) return key;
  const env = process.env.SECRETS_KEY;
  if (env) { key = crypto.createHash('sha256').update(env).digest(); return key; }
  const f = path.join(config.dataDir, '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  key = crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8')).digest();
  return key;
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export function decrypt(blob: string): string {
  const b = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', getKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

export const sha256 = (data: crypto.BinaryLike) => crypto.createHash('sha256').update(data).digest('hex');
