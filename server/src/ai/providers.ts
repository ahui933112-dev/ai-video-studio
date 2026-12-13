import { db } from '../db.js';
import * as repo from '../repo.js';
import { uid } from '../context.js';
import { decrypt, encrypt } from './crypto.js';

export type ProviderKind = 'ollama' | 'openai_compat' | 'gemini';
export type Tier = 'local' | 'free' | 'paid';

export interface ProviderRow {
  id: string; user_id: string; name: string; kind: ProviderKind; base_url: string; api_key_enc: string | null;
  model: string; tier: Tier; enabled: number; priority: number; daily_limit: number | null; minute_limit: number | null;
  price_in: number | null; price_out: number | null; audio_model: string | null; last_test_at: string | null; last_test_ok: number | null;
  last_test_msg: string | null; last_rate_info: string | null; created_at: string;
}

export const DEFAULT_URLS: Record<ProviderKind, string> = {
  ollama: 'http://localhost:11434',
  openai_compat: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

/** ไม่ส่ง api key กลับไปยัง client เด็ดขาด */
export function publicProvider(p: ProviderRow) {
  let last4: string | null = null;
  if (p.api_key_enc) { try { last4 = decrypt(p.api_key_enc).slice(-4); } catch { last4 = '????'; } }
  return {
    id: p.id, name: p.name, kind: p.kind, baseUrl: p.base_url, model: p.model, tier: p.tier,
    enabled: !!p.enabled, priority: p.priority, dailyLimit: p.daily_limit, minuteLimit: p.minute_limit,
    priceIn: p.price_in, priceOut: p.price_out, audioModel: p.audio_model, hasKey: !!p.api_key_enc, keyLast4: last4,
    lastTestAt: p.last_test_at, lastTestOk: p.last_test_ok === null ? null : !!p.last_test_ok, lastTestMsg: p.last_test_msg,
    rateInfo: p.last_rate_info ? JSON.parse(p.last_rate_info) : null, createdAt: p.created_at,
  };
}

export const listProviders = () =>
  db.prepare('SELECT * FROM api_providers WHERE user_id = ? ORDER BY priority, created_at').all(uid()) as unknown as ProviderRow[];

export const getProvider = (id: string) =>
  db.prepare('SELECT * FROM api_providers WHERE id = ? AND user_id = ?').get(id, uid()) as unknown as ProviderRow | undefined;

export interface ProviderInput {
  name: string; kind: ProviderKind; baseUrl: string; apiKey?: string | null; model: string; tier: Tier;
  enabled?: boolean; priority?: number; dailyLimit?: number | null; minuteLimit?: number | null;
  priceIn?: number | null; priceOut?: number | null; audioModel?: string | null;
}

/** กัน SSRF พื้นฐาน: อนุญาตเฉพาะ http/https และห้ามชี้ไปยัง metadata service */
export function assertSafeUrl(u: string) {
  let url: URL;
  try { url = new URL(u); } catch { throw new Error('Base URL ไม่ถูกต้อง'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Base URL ต้องเป็น http หรือ https');
  if (/^169\.254\./.test(url.hostname) || url.hostname === 'metadata.google.internal') throw new Error('Base URL นี้ไม่ได้รับอนุญาต');
}

export function createProvider(i: ProviderInput): ProviderRow {
  assertSafeUrl(i.baseUrl);
  const id = repo.newId();
  db.prepare(
    `INSERT INTO api_providers (id, user_id, name, kind, base_url, api_key_enc, model, tier, enabled, priority, daily_limit, minute_limit, price_in, price_out, audio_model, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, uid(), i.name, i.kind, i.baseUrl.replace(/\/+$/, ''), i.apiKey ? encrypt(i.apiKey) : null, i.model, i.tier,
    i.enabled === false ? 0 : 1, i.priority ?? 100, i.dailyLimit ?? null, i.minuteLimit ?? null, i.priceIn ?? null, i.priceOut ?? null, i.audioModel?.trim() || null, repo.now());
  return getProvider(id)!;
}

export function updateProvider(id: string, i: Partial<ProviderInput>): ProviderRow | null {
  const p = getProvider(id);
  if (!p) return null;
  if (i.baseUrl) assertSafeUrl(i.baseUrl);
  const keyEnc = i.apiKey === undefined ? p.api_key_enc : i.apiKey ? encrypt(i.apiKey) : null; // '' หรือ null = ลบคีย์
  db.prepare(
    `UPDATE api_providers SET name=?, kind=?, base_url=?, api_key_enc=?, model=?, tier=?, enabled=?, priority=?, daily_limit=?, minute_limit=?, price_in=?, price_out=?, audio_model=? WHERE id=?`,
  ).run(i.name ?? p.name, i.kind ?? p.kind, (i.baseUrl ?? p.base_url).replace(/\/+$/, ''), keyEnc, i.model ?? p.model, i.tier ?? p.tier,
    i.enabled === undefined ? p.enabled : i.enabled ? 1 : 0, i.priority ?? p.priority,
    i.dailyLimit === undefined ? p.daily_limit : i.dailyLimit, i.minuteLimit === undefined ? p.minute_limit : i.minuteLimit,
    i.priceIn === undefined ? p.price_in : i.priceIn, i.priceOut === undefined ? p.price_out : i.priceOut,
    i.audioModel === undefined ? p.audio_model : i.audioModel?.trim() || null, id);
  return getProvider(id)!;
}

export const deleteProvider = (id: string) => db.prepare('DELETE FROM api_providers WHERE id = ? AND user_id = ?').run(id, uid()).changes > 0;

export const apiKeyOf = (p: ProviderRow): string | null => (p.api_key_enc ? decrypt(p.api_key_enc) : null);

/** ลบ secret ออกจากข้อความ error ก่อนเก็บ/แสดง */
export function redact(msg: string, p?: ProviderRow): string {
  let m = msg;
  if (p?.api_key_enc) { try { const k = decrypt(p.api_key_enc); if (k.length >= 6) m = m.split(k).join('***'); } catch { /* ignore */ } }
  return m.replace(/(key=|Bearer\s+)[A-Za-z0-9_\-.]{8,}/g, '$1***');
}

// ---- settings ----
export interface AppSettings { economyMode: boolean; quality: 'low' | 'standard' | 'high'; maxFramesPerRun: number; maxRequestsPerRun: number; language: 'en' | 'th' }
const DEFAULTS: AppSettings = { economyMode: true, quality: 'standard', maxFramesPerRun: 100, maxRequestsPerRun: 300, language: 'en' };
export function getSettings(): AppSettings {
  const pre = uid() + '|';
  const rows = db.prepare('SELECT key, value FROM app_settings WHERE substr(key, 1, ?) = ?').all(pre.length, pre) as { key: string; value: string }[];
  const out: any = { ...DEFAULTS };
  for (const r of rows) { try { out[r.key.slice(pre.length)] = JSON.parse(r.value); } catch { /* ignore */ } }
  return out as AppSettings;
}
export function saveSettings(patch: Partial<AppSettings>) {
  const up = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) if (k in DEFAULTS && v !== undefined) up.run(uid() + '|' + k, JSON.stringify(v));
  return getSettings();
}
