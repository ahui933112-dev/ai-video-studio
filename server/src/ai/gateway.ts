import { db } from '../db.js';
import * as repo from '../repo.js';
import { generate as callAdapter, ProviderError, type GenRequest, type RateInfo } from './adapters.js';
import { sha256 } from './crypto.js';
import { uid } from '../context.js';
import { listProviders, getProvider, type ProviderRow } from './providers.js';
import { minuteWaitMs, quotaStatus, recordUsage } from './usage.js';

export class LimitReachedError extends Error {}

export interface Policy {
  /** Provider ที่เลือกใช้ก่อน (ถ้าไม่ระบุใช้ตามลำดับ priority) */
  providerId?: string | null;
  /** Provider ที่มีค่าใช้จ่าย (tier=paid) ที่ผู้ใช้อนุมัติแล้วสำหรับงานนี้ — ไม่อยู่ในรายการ = ห้ามเรียก */
  approvedProviders: string[];
  /** จำกัดจำนวนคำขอจริง (ไม่นับ cache) ต่อการรัน */
  counter?: { n: number; max: number };
  signal?: AbortSignal;
}
export interface GenCall { purpose: string; projectId: string | null; system: string; prompt: string; images: Buffer[]; json?: boolean; maxTokens?: number }
export interface GenResult { text: string; providerName: string; providerId: string | null; model: string; cached: boolean; inputTokens: number | null; outputTokens: number | null }

const cooldown = new Map<string, number>();
const inflight = new Map<string, Promise<GenResult>>();
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }); });

export function eligibleProviders(policy: Pick<Policy, 'providerId' | 'approvedProviders'>): { list: ProviderRow[]; reasons: string[] } {
  const reasons: string[] = [];
  const all = listProviders();
  let list: ProviderRow[] = [];
  for (const p of all) {
    if (!p.enabled) { reasons.push(`${p.name}: ปิดใช้งาน`); continue; }
    if (p.tier === 'paid' && !policy.approvedProviders.includes(p.id)) { reasons.push(`${p.name}: มีค่าใช้จ่าย ยังไม่ได้รับการอนุมัติสำหรับงานนี้`); continue; }
    if (quotaStatus(p).reached) { reasons.push(`${p.name}: ถึงโควตารายวันที่ตั้งไว้`); continue; }
    list.push(p);
  }
  if (policy.providerId) {
    const first = list.find((p) => p.id === policy.providerId);
    list = first ? [first, ...list.filter((p) => p !== first)] : list;
  }
  return { list, reasons };
}

const cacheKey = (p: ProviderRow, c: GenCall) =>
  sha256(JSON.stringify([uid(), p.kind, p.model, c.system, c.prompt, c.json ?? true, c.images.map((b) => sha256(b))]));

export function cacheGet(key: string) {
  return db.prepare('SELECT response, model, input_tokens, output_tokens FROM ai_cache WHERE key = ?').get(key) as any as { response: string; model: string; input_tokens: number | null; output_tokens: number | null } | undefined;
}
const cacheSet = (key: string, model: string, text: string, i: number | null, o: number | null) =>
  db.prepare('INSERT OR REPLACE INTO ai_cache (key, model, response, input_tokens, output_tokens, created_at, user_id) VALUES (?,?,?,?,?,?,?)').run(key, model, text, i, o, repo.now(), uid());

/** ตรวจว่ามี cache สำหรับคำขอนี้หรือไม่ (ใช้ประมาณจำนวนการเรียก API ก่อนเริ่มงาน) */
export function hasCache(call: GenCall, policy: Pick<Policy, 'providerId' | 'approvedProviders'>): boolean {
  const { list } = eligibleProviders(policy);
  return list.some((p) => !!cacheGet(cacheKey(p, call)));
}

function saveRate(p: ProviderRow, r?: RateInfo) {
  if (r) db.prepare('UPDATE api_providers SET last_rate_info = ? WHERE id = ?').run(JSON.stringify({ ...r, at: repo.now() }), p.id);
}

export async function generate(call: GenCall, policy: Policy): Promise<GenResult> {
  const { list, reasons } = eligibleProviders(policy);
  if (!list.length) throw new LimitReachedError(`ไม่มี Provider ที่ใช้ได้: ${reasons.join('; ') || 'ยังไม่ได้ตั้งค่า Provider'}`);

  // 1) cache — ไม่เสียโควตา
  for (const p of list) {
    const hit = cacheGet(cacheKey(p, call));
    if (hit) {
      recordUsage({ providerId: p.id, providerName: p.name, projectId: call.projectId, purpose: call.purpose, model: hit.model, ok: true, cached: true });
      return { text: hit.response, providerName: p.name, providerId: p.id, model: hit.model, cached: true, inputTokens: hit.input_tokens, outputTokens: hit.output_tokens };
    }
  }

  // 2) กันเรียกซ้ำพร้อมกันด้วยคำขอเดียวกัน
  const dedupeKey = cacheKey(list[0]!, call);
  const running = inflight.get(dedupeKey);
  if (running) return running;
  const task = (async () => {
    let lastErr: Error | null = null;
    let allQuota = true;
    for (const p of list) {
      const cd = cooldown.get(p.id) ?? 0;
      if (cd > Date.now()) { lastErr = new ProviderError(`${p.name}: พักการใช้งานชั่วคราว (โควตา/rate limit)`, 429, null, true); continue; }
      if (policy.counter && policy.counter.n >= policy.counter.max) throw new LimitReachedError(`ถึงจำนวนคำขอ API สูงสุดต่อการรัน (${policy.counter.max})`);
      const wait = minuteWaitMs(p);
      if (wait > 0) await sleep(Math.min(wait, 65_000), policy.signal);
      if (policy.signal?.aborted) throw new ProviderError('ถูกยกเลิก', null);
      if (quotaStatus(p).reached) { lastErr = new LimitReachedError(`${p.name}: ถึงโควตารายวันที่ตั้งไว้`); continue; }
      if (policy.counter) policy.counter.n++;
      const req: GenRequest = { system: call.system, prompt: call.prompt, images: call.images, json: call.json ?? true, maxTokens: call.maxTokens, signal: policy.signal };
      try {
        const out = await callAdapter(p, req);
        recordUsage({ providerId: p.id, providerName: p.name, projectId: call.projectId, purpose: call.purpose, model: p.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens, ok: true });
        saveRate(p, out.rate);
        cacheSet(cacheKey(p, call), p.model, out.text, out.inputTokens, out.outputTokens);
        return { text: out.text, providerName: p.name, providerId: p.id, model: p.model, cached: false, inputTokens: out.inputTokens, outputTokens: out.outputTokens };
      } catch (e: any) {
        if (!(e instanceof ProviderError)) throw e;
        recordUsage({ providerId: p.id, providerName: p.name, projectId: call.projectId, purpose: call.purpose, model: p.model, ok: false, error: e.message });
        lastErr = e;
        if (e.message === 'ถูกยกเลิก') throw e;
        if (e.quota) cooldown.set(p.id, Date.now() + Math.max(10, e.retryAfterSec ?? 60) * 1000);
        else allQuota = false;
        if (e.status === 401 || e.status === 403) db.prepare("UPDATE api_providers SET last_test_ok = 0, last_test_msg = ? WHERE id = ?").run('API key ถูกปฏิเสธ (401/403)', p.id);
      }
    }
    if (lastErr instanceof LimitReachedError) throw lastErr;
    if (allQuota) throw new LimitReachedError(`ทุก Provider ถึงโควตา/rate limit: ${lastErr?.message ?? ''}`);
    throw lastErr ?? new Error('เรียก AI ไม่สำเร็จ');
  })();
  inflight.set(dedupeKey, task);
  try { return await task; } finally { inflight.delete(dedupeKey); }
}

export function providerById(id: string) { return getProvider(id); }
