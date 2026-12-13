import { db } from '../db.js';
import { config } from '../config.js';
import { getProject, newId, now } from '../repo.js';

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';
export interface JobRow {
  id: string; project_id: string; kind: string; params: string; status: JobStatus; progress: number;
  message: string; result: string | null; error: string | null; cancel_requested: number;
  created_at: string; started_at: string | null; finished_at: string | null;
  time_limit_sec: number | null; limit_tier: string | null; timed_out: number;
}

export function mapJob(j: JobRow) {
  return {
    id: j.id, projectId: j.project_id, kind: j.kind, status: j.status, progress: j.progress, message: j.message,
    params: JSON.parse(j.params), result: j.result ? JSON.parse(j.result) : null, error: j.error,
    createdAt: j.created_at, startedAt: j.started_at, finishedAt: j.finished_at,
    timeLimitSec: j.time_limit_sec, limitTier: j.limit_tier,
  };
}

export class ActiveJobError extends Error {}

export type LimitTier = 'normal' | 'hard' | 'extreme';

/**
 * ประเมินความยากของงานจากข้อมูลวิดีโอ แล้วกำหนดเพดานเวลา (Watchdog)
 *  - normal  (ทั่วไป)            : ค่าเริ่มต้น 4 ชม.  (ปกติงานใช้ 2–4 ชม. ที่สุด)
 *  - hard    (ยาก)               : ค่าเริ่มต้น 10 ชม.
 *  - extreme (ยากมาก/คลิปยาวมาก) : ค่าเริ่มต้น 24 ชม.
 * เป็นการประเมินแบบหยาบ (heuristic) ไม่ใช่การพยากรณ์เวลาจริง
 */
export function jobLimit(projectId: string, kind: string): { tier: LimitTier; seconds: number; reason: string } {
  const v = getProject(projectId)?.video;
  const dur = v?.duration ?? 0;
  const px = (v?.displayWidth ?? v?.width ?? 0) * (v?.displayHeight ?? v?.height ?? 0);
  const ai = kind === 'analyze_frames' || kind === 'analyze_scenes';
  let tier: LimitTier = 'normal'; let reason = 'งานทั่วไป';
  if (dur > 3600 * 2 || (dur > 3600 && px >= 3840 * 2160) || (ai && dur > 3600)) { tier = 'extreme'; reason = 'คลิปยาวมาก หรือความละเอียดสูงมาก'; }
  else if (dur > 1800 || px >= 2560 * 1440 || (ai && dur > 600)) { tier = 'hard'; reason = 'คลิปยาว/ความละเอียดสูง/ต้องเรียก AI จำนวนมาก'; }
  const seconds = config.jobLimitOverrideSec ?? Math.round(config.jobLimitHours[tier] * 3600);
  return { tier, seconds, reason };
}

export function enqueue(projectId: string, kind: string, params: unknown): JobRow {
  const active = db
    .prepare("SELECT id FROM jobs WHERE project_id = ? AND kind = ? AND status IN ('queued','running')")
    .get(projectId, kind);
  if (active) throw new ActiveJobError('มีงานประเภทนี้กำลังทำงานหรือรอคิวอยู่แล้ว');
  const id = newId();
  const lim = jobLimit(projectId, kind);
  db.prepare('INSERT INTO jobs (id, project_id, kind, params, status, created_at, time_limit_sec, limit_tier) VALUES (?,?,?,?,?,?,?,?)').run(
    id, projectId, kind, JSON.stringify(params ?? {}), 'queued', now(), lim.seconds, lim.tier,
  );
  return getJob(id)!;
}

export function getJob(id: string): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow | undefined;
}

export function listJobs(projectId: string, limit = 30): JobRow[] {
  return db.prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(projectId, limit) as unknown as JobRow[];
}

/** หยิบงานที่เก่าที่สุดในคิวแบบ atomic (ปลอดภัยแม้มีหลาย worker) */
export function claimNext(): JobRow | undefined {
  db.exec('BEGIN IMMEDIATE');
  try {
    const j = db.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1").get() as unknown as JobRow | undefined;
    if (j) db.prepare("UPDATE jobs SET status = 'running', started_at = ?, message = 'เริ่มทำงาน' WHERE id = ?").run(now(), j.id);
    db.exec('COMMIT');
    return j ? getJob(j.id) : undefined;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function setProgress(id: string, progress: number, message?: string) {
  const p = Math.max(0, Math.min(100, progress));
  if (message === undefined) db.prepare('UPDATE jobs SET progress = ? WHERE id = ?').run(p, id);
  else db.prepare('UPDATE jobs SET progress = ?, message = ? WHERE id = ?').run(p, message, id);
}

export function finish(id: string, status: 'done' | 'error' | 'cancelled', opts: { result?: unknown; error?: string; message?: string } = {}) {
  db.prepare('UPDATE jobs SET status = ?, result = ?, error = ?, message = ?, finished_at = ?, progress = CASE WHEN ? = \'done\' THEN 100 ELSE progress END WHERE id = ?').run(
    status, opts.result === undefined ? null : JSON.stringify(opts.result), opts.error ?? null,
    opts.message ?? (status === 'done' ? 'เสร็จสิ้น' : status === 'cancelled' ? 'ยกเลิกแล้ว' : 'ล้มเหลว'), now(), status, id,
  );
}

export function isCancelRequested(id: string): boolean {
  const r = db.prepare('SELECT cancel_requested AS c FROM jobs WHERE id = ?').get(id) as any;
  return !!r?.c;
}

/** คืน true ถ้างานถูกยกเลิกทันที (ยังไม่เริ่ม) หรือถูกร้องขอให้หยุด (กำลังทำ) */
export function requestCancel(id: string): 'cancelled' | 'requested' | 'finished' {
  const j = getJob(id);
  if (!j || j.status === 'done' || j.status === 'error' || j.status === 'cancelled') return 'finished';
  if (j.status === 'queued') {
    finish(id, 'cancelled');
    return 'cancelled';
  }
  db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(id);
  return 'requested';
}

/** worker เริ่มใหม่: งานที่ค้าง running แสดงว่า worker ก่อนหน้าตาย */
export function failOrphans() {
  db.prepare("UPDATE jobs SET status = 'error', error = 'Worker หยุดทำงานกลางคัน', message = 'ล้มเหลว', finished_at = ? WHERE status = 'running'").run(now());
}

/** ทำเครื่องหมายว่างานเกินเวลา แล้วสั่งหยุด (handler จะโยน CancelledError เมื่อเห็น cancel_requested) */
export function markTimedOut(id: string) {
  db.prepare('UPDATE jobs SET timed_out = 1, cancel_requested = 1 WHERE id = ?').run(id);
}
export function wasTimedOut(id: string): boolean {
  return !!(db.prepare('SELECT timed_out AS t FROM jobs WHERE id = ?').get(id) as any)?.t;
}
