import { db } from './db.js';
import * as repo from './repo.js';
import * as sr from './scenesRepo.js';

export const KINDS = ['speech', 'music', 'sfx', 'ambient', 'silence', 'sound'] as const;
export type SegKind = (typeof KINDS)[number];
export interface SegRow { id: number; project_id: string; start_ts: number; end_ts: number; kind: string; speaker: string | null; text: string; emotion: string | null; source: string; edited: number }

export const mapSeg = (s: SegRow) => ({ id: s.id, start: s.start_ts, end: s.end_ts, kind: s.kind as SegKind, speaker: s.speaker, text: s.text, emotion: s.emotion, source: s.source, edited: !!s.edited });
export const listSegs = (pid: string) => db.prepare('SELECT * FROM transcript_segments WHERE project_id = ? ORDER BY start_ts, id').all(pid) as unknown as SegRow[];
export const getSeg = (pid: string, id: number) => db.prepare('SELECT * FROM transcript_segments WHERE project_id = ? AND id = ?').get(pid, id) as unknown as SegRow | undefined;
export const getAnalysis = (pid: string) => db.prepare('SELECT * FROM audio_analysis WHERE project_id = ?').get(pid) as any;

export class TrError extends Error { constructor(m: string, public status = 400) { super(m); } }

function check(start: number, end: number, dur: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > dur + 0.05 || !(end >= start)) throw new TrError(`เวลาไม่ถูกต้อง (ต้องอยู่ในช่วง 0–${dur.toFixed(2)} วินาที และจุดจบไม่น้อยกว่าจุดเริ่ม)`);
}

export function createSeg(pid: string, dur: number, b: { start: number; end: number; kind: SegKind; speaker?: string | null; text?: string; emotion?: string | null }) {
  check(b.start, b.end, dur);
  const r = db.prepare('INSERT INTO transcript_segments (project_id, start_ts, end_ts, kind, speaker, text, emotion, source, edited) VALUES (?,?,?,?,?,?,?,?,1)')
    .run(pid, b.start, b.end, b.kind, b.speaker ?? null, b.text ?? '', b.emotion ?? null, 'manual');
  return getSeg(pid, Number(r.lastInsertRowid))!;
}

export function updateSeg(pid: string, id: number, dur: number, b: Partial<{ start: number; end: number; kind: SegKind; speaker: string | null; text: string; emotion: string | null }>) {
  const s = getSeg(pid, id); if (!s) throw new TrError('ไม่พบรายการ', 404);
  const n = { start: b.start ?? s.start_ts, end: b.end ?? s.end_ts };
  check(n.start, n.end, dur);
  db.prepare('UPDATE transcript_segments SET start_ts=?, end_ts=?, kind=?, speaker=?, text=?, emotion=?, edited=1 WHERE id=?')
    .run(n.start, n.end, b.kind ?? s.kind, b.speaker === undefined ? s.speaker : b.speaker, b.text ?? s.text, b.emotion === undefined ? s.emotion : b.emotion, id);
  return getSeg(pid, id)!;
}

export const deleteSeg = (pid: string, id: number) => db.prepare('DELETE FROM transcript_segments WHERE project_id = ? AND id = ?').run(pid, id).changes > 0;

const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * เติมช่อง “บทสนทนา” และ “เสียง” ของแต่ละ Scene จาก Transcript — ข้อความที่ได้มาจากการถอดเสียงจริงเท่านั้น
 * ไม่เขียนทับข้อความที่ผู้ใช้แก้เอง (ตรวจจากค่าที่ระบบเขียนไว้ครั้งก่อนใน data.auto)
 */
export function applyToScenes(pid: string) {
  const an = getAnalysis(pid);
  const segs = listSegs(pid);
  let updated = 0, skipped = 0;
  for (const sc of sr.listScenes(pid)) {
    const covered = an ? overlap(sc.start_ts, sc.end_ts, an.range_start, an.range_end) : 0;
    const dlg: string[] = []; const dur = { speech: 0, silence: 0, sound: 0, music: 0, sfx: 0, ambient: 0 } as Record<string, number>;
    for (const g of segs) {
      const o = overlap(sc.start_ts, sc.end_ts, g.start_ts, g.end_ts);
      if (g.kind === 'speech') {
        const mid = (g.start_ts + g.end_ts) / 2;
        if (g.text && mid >= sc.start_ts && mid < sc.end_ts) dlg.push(`[${mmss(g.start_ts)}] ${g.speaker ? g.speaker + ': ' : ''}${g.text}`);
      }
      if (o > 0) dur[g.kind] = (dur[g.kind] ?? 0) + o;
    }
    const parts: string[] = [];
    if (covered > 0) {
      if (dur.speech! > 0.05) parts.push(`มีเสียงพูดรวม ${dur.speech!.toFixed(1)} วินาที`);
      if (dur.music! > 0) parts.push(`ดนตรี ${dur.music!.toFixed(1)} วินาที (ผู้ใช้ระบุ)`);
      if (dur.sfx! > 0) parts.push(`เสียงเอฟเฟกต์ ${dur.sfx!.toFixed(1)} วินาที (ผู้ใช้ระบุ)`);
      if (dur.ambient! > 0) parts.push(`เสียงบรรยากาศ ${dur.ambient!.toFixed(1)} วินาที (ผู้ใช้ระบุ)`);
      if (dur.silence! > 0.05) parts.push(`ช่วงเงียบ ${dur.silence!.toFixed(1)} วินาที`);
      if (dur.sound! > 0.05) parts.push(`มีเสียงอื่นที่ไม่ใช่เสียงพูด ${dur.sound!.toFixed(1)} วินาที (ยังไม่จำแนกว่าเป็นดนตรีหรือเอฟเฟกต์)`);
      if (!parts.length) parts.push('ไม่พบเสียงพูด');
    }
    const next = { dialogue: covered > 0 ? dlg.join('\n') : '', audio: parts.join(' · ') };
    if (covered <= 0) { skipped++; continue; }
    sr.mutateSceneData(pid, sc.id, (d) => {
      const auto = (d.auto ?? {}) as Record<string, string>;
      let touched = false;
      for (const k of ['dialogue', 'audio'] as const) {
        const cur = String(d[k] ?? '');
        if (cur === '' || cur === (auto[k] ?? '')) { d[k] = next[k]; auto[k] = next[k]; touched = true; }
      }
      d.auto = auto;
      if (touched) updated++; else skipped++;
    });
  }
  return { updated, skipped };
}
