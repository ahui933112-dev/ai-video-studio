import { db } from './db.js';
import { newId, now } from './repo.js';

export type EntityKind = 'character' | 'object';
export interface EntityRow { id: string; project_id: string; kind: EntityKind; ref: string; name: string; data: string; source: string; created_at: string; updated_at: string }

export const listEntities = (pid: string, kind: EntityKind) =>
  db.prepare('SELECT * FROM entities WHERE project_id = ? AND kind = ? ORDER BY CAST(SUBSTR(ref, 2) AS INTEGER)').all(pid, kind) as unknown as EntityRow[];

export const getEntity = (pid: string, id: string) =>
  db.prepare('SELECT * FROM entities WHERE project_id = ? AND id = ?').get(pid, id) as unknown as EntityRow | undefined;

export const appearancesOf = (id: string) =>
  (db.prepare(
    `SELECT a.id, a.scene_id, a.data, s.idx, s.start_ts, s.end_ts FROM entity_appearances a LEFT JOIN scenes s ON s.id = a.scene_id
     WHERE a.entity_id = ? ORDER BY s.start_ts`,
  ).all(id) as any[]).map((a) => ({ id: a.id, sceneId: a.scene_id, sceneIdx: a.idx, start: a.start_ts, end: a.end_ts, data: JSON.parse(a.data) }));

export function mapEntity(e: EntityRow) {
  return { id: e.id, ref: e.ref, kind: e.kind, name: e.name, data: JSON.parse(e.data), source: e.source, appearances: appearancesOf(e.id), updatedAt: e.updated_at };
}

export function createEntity(pid: string, kind: EntityKind, name: string | null, data: Record<string, unknown>, source: 'ai' | 'manual'): EntityRow {
  const prefix = kind === 'character' ? 'C' : 'O';
  const max = (db.prepare("SELECT COALESCE(MAX(CAST(SUBSTR(ref, 2) AS INTEGER)), 0) AS m FROM entities WHERE project_id = ? AND kind = ?").get(pid, kind) as any).m as number;
  const ref = `${prefix}${max + 1}`;
  const id = newId();
  const t = now();
  db.prepare('INSERT INTO entities (id, project_id, kind, ref, name, data, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, pid, kind, ref, name?.trim() || (kind === 'character' ? `ตัวละคร ${ref}` : `วัตถุ ${ref}`), JSON.stringify(data), source, t, t);
  return getEntity(pid, id)!;
}

export function updateEntity(pid: string, id: string, patch: { name?: string; data?: Record<string, unknown> }) {
  const e = getEntity(pid, id);
  if (!e) return null;
  const data = patch.data ? { ...JSON.parse(e.data), ...patch.data, userEdited: true } : JSON.parse(e.data);
  db.prepare('UPDATE entities SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(patch.name?.trim() || e.name, JSON.stringify(data), now(), id);
  return getEntity(pid, id)!;
}

export const deleteEntity = (pid: string, id: string) => db.prepare('DELETE FROM entities WHERE project_id = ? AND id = ?').run(pid, id).changes > 0;

/** รวม from เข้า into: ย้ายประวัติการปรากฏทั้งหมดแล้วลบ from (ใช้แก้กรณี AI แยกตัวละครเดียวกันเป็นสองคน) */
export function mergeEntities(pid: string, fromId: string, intoId: string) {
  const from = getEntity(pid, fromId), into = getEntity(pid, intoId);
  if (!from || !into || from.kind !== into.kind || from.id === into.id) return null;
  db.exec('BEGIN');
  try {
    const a = JSON.parse(into.data), b = JSON.parse(from.data);
    for (const k of Object.keys(b)) if (!a[k] && b[k]) a[k] = b[k]; // เติมเฉพาะช่องที่ว่าง
    db.prepare('UPDATE entities SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(a), now(), into.id);
    db.prepare('UPDATE entity_appearances SET entity_id = ? WHERE entity_id = ?').run(into.id, from.id);
    db.prepare('DELETE FROM entities WHERE id = ?').run(from.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return getEntity(pid, into.id)!;
}

export const clearSceneAppearances = (pid: string, sceneId: string) =>
  db.prepare('DELETE FROM entity_appearances WHERE project_id = ? AND scene_id = ?').run(pid, sceneId);

export const addAppearance = (pid: string, entityId: string, sceneId: string, data: unknown) =>
  db.prepare('INSERT INTO entity_appearances (entity_id, project_id, scene_id, data) VALUES (?,?,?,?)').run(entityId, pid, sceneId, JSON.stringify(data));

export function summaryOf(e: EntityRow): string {
  const d = JSON.parse(e.data) as Record<string, string>;
  const parts = ['face', 'hairStyle', 'hairColor', 'clothing', 'body', 'accessories', 'description'].map((k) => d[k]).filter(Boolean);
  return parts.join('; ').slice(0, 400) || '(no description)';
}
