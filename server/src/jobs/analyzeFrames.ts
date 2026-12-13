import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import * as repo from '../repo.js';
import { framesDir, pad } from './extract.js';
import { setProgress, type JobRow } from './queue.js';
import { cancelSignal } from './aiCommon.js';
import { generate, LimitReachedError } from '../ai/gateway.js';
import { ProviderError } from '../ai/adapters.js';
import { aHash, FRAME_SYSTEM, framePrompt, hamming, normalizeFrame, ParseError, parseModelJson, prepImage, PROMPT_VERSION, type Quality } from '../ai/prompts.js';

export interface AnalyzeFramesParams {
  frameIdxs: number[]; quality: Quality; providerId?: string | null; approvedProviders: string[];
  economy: boolean; maxRequests: number; language: 'en' | 'th'; force: boolean;
}

export const framePromptText = (ts: number) => `${framePrompt(ts)}\n[prompt ${PROMPT_VERSION}]`;

export async function loadFrameImage(pid: string, idx: number, quality: Quality): Promise<Buffer> {
  const f = path.join(framesDir(pid), 'full', `${pad(idx)}.jpg`);
  return prepImage(fs.readFileSync(f), quality);
}

export async function runAnalyzeFrames(job: JobRow) {
  const p = JSON.parse(job.params) as AnalyzeFramesParams;
  const pid = job.project_id;
  const idxs = [...new Set(p.frameIdxs)].sort((a, b) => a - b);
  const ts = new Map<number, number>((db.prepare('SELECT idx, ts FROM frames WHERE project_id = ?').all(pid) as any[]).map((r) => [r.idx, r.ts]));
  const cs = cancelSignal(job.id);
  const counter = { n: 0, max: p.maxRequests };
  const policy = { providerId: p.providerId, approvedProviders: p.approvedProviders, counter, signal: cs.signal };
  const stat = { analyzed: 0, cached: 0, reused: 0, skipped: 0, failed: 0, stoppedByLimit: false, stopReason: '' as string, apiCalls: 0 };
  const has = db.prepare('SELECT 1 FROM frame_analysis WHERE project_id = ? AND frame_idx = ?');
  const put = db.prepare(
    `INSERT INTO frame_analysis (project_id, frame_idx, result, provider_name, model, cached, reused_from, created_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(project_id, frame_idx) DO UPDATE SET result=excluded.result, provider_name=excluded.provider_name, model=excluded.model, cached=excluded.cached, reused_from=excluded.reused_from, created_at=excluded.created_at`,
  );
  let prevHash: bigint | null = null, prevIdx: number | null = null, consecutiveFail = 0, lastError = '';
  try {
    for (let n = 0; n < idxs.length; n++) {
      cs.check();
      const idx = idxs[n]!;
      setProgress(job.id, (n / idxs.length) * 100, `วิเคราะห์เฟรม ${n + 1}/${idxs.length}`);
      if (!p.force && has.get(pid, idx)) { stat.skipped++; continue; }
      let img: Buffer;
      try { img = await loadFrameImage(pid, idx, p.quality); } catch { stat.failed++; lastError = `อ่านไฟล์เฟรม ${idx} ไม่ได้`; continue; }

      if (p.economy) {
        const h = await aHash(img);
        if (prevHash !== null && prevIdx !== null && hamming(h, prevHash) <= 2) {
          const prev = db.prepare('SELECT result, provider_name, model FROM frame_analysis WHERE project_id = ? AND frame_idx = ?').get(pid, prevIdx) as any;
          if (prev) { put.run(pid, idx, prev.result, prev.provider_name, prev.model, 0, prevIdx, repo.now()); stat.reused++; prevHash = h; prevIdx = idx; continue; }
        }
        prevHash = h;
      }

      const t = ts.get(idx) ?? 0;
      const before = counter.n;
      try {
        let res = await generate({ purpose: 'frame_analysis', projectId: pid, system: FRAME_SYSTEM(p.language), prompt: framePromptText(t), images: [img] }, policy);
        let parsed;
        try { parsed = normalizeFrame(parseModelJson(res.text)); }
        catch (e) {
          if (!(e instanceof ParseError)) throw e;
          res = await generate({ purpose: 'frame_analysis', projectId: pid, system: FRAME_SYSTEM(p.language), prompt: framePromptText(t) + '\nIMPORTANT: respond with ONE valid JSON object only.', images: [img] }, policy);
          parsed = normalizeFrame(parseModelJson(res.text));
        }
        put.run(pid, idx, JSON.stringify(parsed), res.providerName, res.model, res.cached ? 1 : 0, null, repo.now());
        res.cached ? stat.cached++ : stat.analyzed++;
        consecutiveFail = 0;
        prevIdx = idx;
      } catch (e: any) {
        if (e instanceof LimitReachedError) { stat.stoppedByLimit = true; stat.stopReason = e.message; break; }
        if (e?.name === 'CancelledError' || e?.message === 'cancelled' || e?.message === 'ถูกยกเลิก') throw (cs.check(), e);
        stat.failed++; consecutiveFail++;
        lastError = e instanceof ParseError ? `เฟรม ${idx}: ${e.message}` : String(e?.message ?? e);
        if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) throw new Error(`Provider ปฏิเสธการเข้าถึง: ${lastError}`);
        if (consecutiveFail >= 5) throw new Error(`ผิดพลาดต่อเนื่อง 5 เฟรม: ${lastError}`);
      } finally { stat.apiCalls += counter.n - before; }
    }
  } finally { cs.stop(); }
  return { ...stat, total: idxs.length, lastError: lastError || undefined };
}
