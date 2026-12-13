import { db } from './db.js';
import { newId, now } from './repo.js';

export const MIN_GAP = 0.04;

export interface SceneRow {
  id: string; project_id: string; idx: number; start_ts: number; end_ts: number;
  transition: string; source: string; data: string; updated_at: string;
}

export const mapScene = (s: SceneRow) => ({
  id: s.id, idx: s.idx, start: s.start_ts, end: s.end_ts, duration: s.end_ts - s.start_ts,
  transition: s.transition, source: s.source, data: JSON.parse(s.data), updatedAt: s.updated_at,
});

export class SceneError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const listScenes = (pid: string) =>
  db.prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY start_ts').all(pid) as unknown as SceneRow[];

export const getScene = (pid: string, sid: string) =>
  db.prepare('SELECT * FROM scenes WHERE project_id = ? AND id = ?').get(pid, sid) as unknown as SceneRow | undefined;

function reindex(pid: string) {
  const rows = listScenes(pid);
  const up = db.prepare('UPDATE scenes SET idx = ? WHERE id = ?');
  rows.forEach((r, i) => up.run(i, r.id));
}

function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function initScene(pid: string, start: number, end: number) {
  if (listScenes(pid).length) throw new SceneError('มี Scene อยู่แล้ว', 409);
  db.prepare('INSERT INTO scenes (id, project_id, idx, start_ts, end_ts, transition, source, data, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(newId(), pid, 0, start, end, 'start', 'manual', '{}', now());
}

export function updateScene(pid: string, sid: string, patch: { start?: number; end?: number; transition?: string; data?: Record<string, unknown> }) {
  tx(() => {
    const all = listScenes(pid);
    const i = all.findIndex((s) => s.id === sid);
    if (i < 0) throw new SceneError('ไม่พบ Scene', 404);
    const s = all[i]!, prev = all[i - 1], next = all[i + 1];
    if (patch.start !== undefined) {
      if (!prev) throw new SceneError('Scene แรกเริ่มที่จุดเริ่มของช่วงวิเคราะห์ แก้ไม่ได้');
      if (patch.start < prev.start_ts + MIN_GAP || patch.start > s.end_ts - MIN_GAP) throw new SceneError('จุดเริ่มต้องอยู่ระหว่าง Scene ก่อนหน้าและจุดจบของ Scene นี้');
      db.prepare('UPDATE scenes SET end_ts = ?, updated_at = ? WHERE id = ?').run(patch.start, now(), prev.id);
      db.prepare('UPDATE scenes SET start_ts = ?, source = ? WHERE id = ?').run(patch.start, 'manual', s.id);
    }
    if (patch.end !== undefined) {
      if (!next) throw new SceneError('Scene สุดท้ายจบที่จุดจบของช่วงวิเคราะห์ แก้ไม่ได้');
      const st = patch.start ?? s.start_ts;
      if (patch.end < st + MIN_GAP || patch.end > next.end_ts - MIN_GAP) throw new SceneError('จุดจบต้องอยู่ระหว่างจุดเริ่มของ Scene นี้และจุดจบของ Scene ถัดไป');
      db.prepare('UPDATE scenes SET start_ts = ?, updated_at = ? WHERE id = ?').run(patch.end, now(), next.id);
      db.prepare('UPDATE scenes SET end_ts = ?, source = ? WHERE id = ?').run(patch.end, 'manual', s.id);
    }
    if (patch.transition !== undefined) db.prepare('UPDATE scenes SET transition = ? WHERE id = ?').run(patch.transition, s.id);
    if (patch.data !== undefined) {
      const merged = { ...JSON.parse(s.data), ...patch.data };
      db.prepare('UPDATE scenes SET data = ? WHERE id = ?').run(JSON.stringify(merged), s.id);
    }
    db.prepare('UPDATE scenes SET updated_at = ? WHERE id = ?').run(now(), s.id);
  });
}

export function splitScene(pid: string, time: number) {
  tx(() => {
    const s = listScenes(pid).find((x) => time > x.start_ts + MIN_GAP && time < x.end_ts - MIN_GAP);
    if (!s) throw new SceneError('เวลาที่เลือกไม่อยู่ภายใน Scene ใดหรืออยู่ใกล้ขอบเกินไป');
    db.prepare('UPDATE scenes SET end_ts = ?, updated_at = ? WHERE id = ?').run(time, now(), s.id);
    db.prepare('INSERT INTO scenes (id, project_id, idx, start_ts, end_ts, transition, source, data, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(newId(), pid, s.idx + 1, time, s.end_ts, 'cut', 'manual', '{}', now());
    reindex(pid);
  });
}

/** ลบข้อมูลที่ผูกกับ Scene ที่ถูกลบ/รวม: Prompt, ข้อเสนอปรับปรุง, การปรากฏของตัวละคร/วัตถุ (ย้ายไป Scene ที่คงอยู่เมื่อรวม) */
function cleanupScene(pid: string, sid: string, keepId?: string) {
  if (keepId) {
    db.prepare(`UPDATE entity_appearances SET scene_id = ? WHERE project_id = ? AND scene_id = ?
      AND entity_id NOT IN (SELECT entity_id FROM entity_appearances WHERE project_id = ? AND scene_id = ?)`).run(keepId, pid, sid, pid, keepId);
  }
  for (const t of ['entity_appearances', 'prompt_elements', 'prompt_outputs', 'prompt_improvements']) db.prepare(`DELETE FROM ${t} WHERE project_id = ? AND scene_id = ?`).run(pid, sid);
}

export function mergeWithNext(pid: string, sid: string) {
  tx(() => {
    const all = listScenes(pid);
    const i = all.findIndex((s) => s.id === sid);
    if (i < 0) throw new SceneError('ไม่พบ Scene', 404);
    const next = all[i + 1];
    if (!next) throw new SceneError('นี่คือ Scene สุดท้าย ไม่มี Scene ถัดไปให้รวม');
    db.prepare('UPDATE scenes SET end_ts = ?, source = ?, updated_at = ? WHERE id = ?').run(next.end_ts, 'manual', now(), sid);
    cleanupScene(pid, next.id, sid);
    db.prepare('DELETE FROM scenes WHERE id = ?').run(next.id);
    reindex(pid);
  });
}

/** ลบ Scene = ให้ Scene ข้างเคียงขยายมาครอบช่วงเวลานั้น (Scene ต้องต่อเนื่องครอบทั้งช่วงวิเคราะห์เสมอ) */
export function deleteScene(pid: string, sid: string) {
  tx(() => {
    const all = listScenes(pid);
    const i = all.findIndex((s) => s.id === sid);
    if (i < 0) throw new SceneError('ไม่พบ Scene', 404);
    const s = all[i]!, prev = all[i - 1], next = all[i + 1];
    if (prev) db.prepare('UPDATE scenes SET end_ts = ?, source = ?, updated_at = ? WHERE id = ?').run(s.end_ts, 'manual', now(), prev.id);
    else if (next) db.prepare("UPDATE scenes SET start_ts = ?, transition = 'start', source = ?, updated_at = ? WHERE id = ?").run(s.start_ts, 'manual', now(), next.id);
    cleanupScene(pid, sid);
    db.prepare('DELETE FROM scenes WHERE id = ?').run(sid);
    reindex(pid);
  });
}

/** แก้ไข data ของ Scene ด้วยฟังก์ชัน (ใช้โดยงานวิเคราะห์ AI) */
export function mutateSceneData(pid: string, sid: string, fn: (data: Record<string, any>) => void) {
  const s = getScene(pid, sid);
  if (!s) return;
  const d = JSON.parse(s.data);
  fn(d);
  db.prepare('UPDATE scenes SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), now(), sid);
}
