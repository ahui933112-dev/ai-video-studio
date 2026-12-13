import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { paths } from '../config.js';
import { newId, now } from '../repo.js';
import type { VideoMeta } from '../media.js';

export const recDir = (pid: string) => path.join(paths.project(pid), 'recreations');
export const checkDir = (pid: string, cid: string) => path.join(paths.project(pid), 'checks', cid);
export const MAX_RECREATIONS = 5;

export const mapRec = (r: any) => ({ id: r.id, originalName: r.original_name, mime: r.mime, sizeBytes: r.size_bytes, duration: r.duration, width: r.width, height: r.height, fps: r.fps, hasAudio: !!r.has_audio, createdAt: r.created_at });
export const listRecs = (pid: string) => (db.prepare('SELECT * FROM recreations WHERE project_id = ? ORDER BY created_at DESC, rowid DESC').all(pid) as any[]);
export const getRec = (pid: string, id: string) => db.prepare('SELECT * FROM recreations WHERE project_id = ? AND id = ?').get(pid, id) as any | undefined;

export function addRec(pid: string, f: { originalName: string; storedName: string; mime: string; sizeBytes: number }, m: VideoMeta) {
  const id = newId();
  db.prepare('INSERT INTO recreations (id, project_id, original_name, stored_name, mime, size_bytes, duration, width, height, fps, has_audio, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, pid, f.originalName, f.storedName, f.mime, f.sizeBytes, m.duration, m.displayWidth, m.displayHeight, m.fps, m.hasAudio ? 1 : 0, now());
  return id;
}
export function removeRec(pid: string, id: string) {
  const r = getRec(pid, id); if (!r) return false;
  for (const c of db.prepare('SELECT id FROM recreation_checks WHERE recreation_id = ?').all(id) as any[]) fs.rmSync(checkDir(pid, c.id), { recursive: true, force: true });
  db.prepare('DELETE FROM recreation_checks WHERE recreation_id = ?').run(id);
  db.prepare('DELETE FROM recreations WHERE id = ?').run(id);
  fs.rmSync(path.join(recDir(pid), r.stored_name), { force: true });
  return true;
}
export function saveCheck(pid: string, recId: string, params: unknown, result: any) {
  const id = newId();
  db.prepare('INSERT INTO recreation_checks (id, project_id, recreation_id, params, result, overall, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, pid, recId, JSON.stringify(params), JSON.stringify(result), result.overall ?? null, now());
  return id;
}
export const listChecks = (pid: string) => (db.prepare('SELECT id, recreation_id, params, overall, created_at FROM recreation_checks WHERE project_id = ? ORDER BY created_at DESC, rowid DESC').all(pid) as any[])
  .map((c) => ({ id: c.id, recreationId: c.recreation_id, params: JSON.parse(c.params), overall: c.overall, createdAt: c.created_at }));
export const getCheck = (pid: string, id: string) => {
  const c = db.prepare('SELECT * FROM recreation_checks WHERE project_id = ? AND id = ?').get(pid, id) as any;
  return c ? { id: c.id, recreationId: c.recreation_id, params: JSON.parse(c.params), overall: c.overall as number | null, createdAt: c.created_at as string, result: JSON.parse(c.result) } : undefined;
};
export function removeCheck(pid: string, id: string) {
  const r = db.prepare('DELETE FROM recreation_checks WHERE project_id = ? AND id = ?').run(pid, id);
  fs.rmSync(checkDir(pid, id), { recursive: true, force: true });
  return Number(r.changes) > 0;
}
