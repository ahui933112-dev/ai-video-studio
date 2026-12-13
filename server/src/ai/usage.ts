import { db } from '../db.js';
import * as repo from '../repo.js';
import { uid } from '../context.js';
import type { ProviderRow } from './providers.js';

export interface UsageInput {
  providerId: string | null; providerName: string | null; projectId: string | null; purpose: string; model: string | null;
  inputTokens?: number | null; outputTokens?: number | null; ok: boolean; cached?: boolean; error?: string | null;
}

export function recordUsage(u: UsageInput) {
  db.prepare(
    'INSERT INTO api_usage (provider_id, provider_name, project_id, purpose, model, input_tokens, output_tokens, ok, cached, error, created_at, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(u.providerId, u.providerName, u.projectId, u.purpose, u.model, u.inputTokens ?? null, u.outputTokens ?? null, u.ok ? 1 : 0, u.cached ? 1 : 0, u.error?.slice(0, 300) ?? null, repo.now(), uid());
}

const countSince = (providerId: string, ms: number) =>
  (db.prepare('SELECT COUNT(*) AS c FROM api_usage WHERE provider_id = ? AND cached = 0 AND created_at >= ?').get(providerId, new Date(Date.now() - ms).toISOString()) as any).c as number;

/** นับแบบ rolling window (24 ชม. / 1 นาที) — ผู้ให้บริการแต่ละรายรีเซ็ตโควตาไม่เหมือนกัน ค่านี้เป็นการประมาณฝั่งเรา */
export function quotaStatus(p: ProviderRow) {
  const day = countSince(p.id, 86_400_000);
  const minute = countSince(p.id, 60_000);
  const dayReached = p.daily_limit !== null && day >= p.daily_limit;
  return {
    usedDay: day, usedMinute: minute, dailyLimit: p.daily_limit, minuteLimit: p.minute_limit,
    remainingDay: p.daily_limit === null ? null : Math.max(0, p.daily_limit - day),
    reached: dayReached, nearLimit: p.daily_limit !== null && !dayReached && day >= p.daily_limit * 0.8,
  };
}

/** ms ที่ต้องรอเพื่อให้ไม่เกินโควตาต่อนาที */
export function minuteWaitMs(p: ProviderRow): number {
  if (p.minute_limit === null) return 0;
  const rows = db.prepare('SELECT created_at FROM api_usage WHERE provider_id = ? AND cached = 0 AND created_at >= ? ORDER BY created_at').all(p.id, new Date(Date.now() - 60_000).toISOString()) as { created_at: string }[];
  if (rows.length < p.minute_limit) return 0;
  const oldestInWindow = new Date(rows[rows.length - p.minute_limit]!.created_at).getTime();
  return Math.max(0, oldestInWindow + 60_000 - Date.now() + 50);
}

export function usageHistory(limit = 100) {
  return (db.prepare('SELECT * FROM api_usage WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(uid(), limit) as any[]).map((r) => ({
    id: r.id, providerId: r.provider_id, providerName: r.provider_name, projectId: r.project_id, purpose: r.purpose, model: r.model,
    inputTokens: r.input_tokens, outputTokens: r.output_tokens, ok: !!r.ok, cached: !!r.cached, error: r.error, createdAt: r.created_at,
  }));
}

export function usageSummary(providers: ProviderRow[]) {
  return providers.map((p) => {
    const q = quotaStatus(p);
    const t = db.prepare(
      `SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens),0) AS i, COALESCE(SUM(output_tokens),0) AS o,
              SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) AS fails
       FROM api_usage WHERE provider_id = ? AND cached = 0`,
    ).get(p.id) as any;
    const cost = p.price_in !== null || p.price_out !== null ? ((t.i * (p.price_in ?? 0)) + (t.o * (p.price_out ?? 0))) / 1e6 : null;
    return { providerId: p.id, name: p.name, tier: p.tier, quota: q, totalCalls: t.calls, failedCalls: t.fails ?? 0, inputTokens: t.i, outputTokens: t.o, estimatedCostUsd: cost };
  });
}

export const cacheStats = () => {
  const c = db.prepare('SELECT COUNT(*) AS n FROM ai_cache WHERE user_id = ?').get(uid()) as any;
  const h = db.prepare('SELECT COUNT(*) AS n FROM api_usage WHERE cached = 1 AND user_id = ?').get(uid()) as any;
  return { entries: c.n as number, hits: h.n as number };
};
