// ทำสำเนาโปรเจกต์ครบชุด: วิดีโอ + เฟรม + Scene + ผลวิเคราะห์ + ตัวละคร/วัตถุ (พร้อมภาพอ้างอิง) + Transcript + Prompt
// ไม่คัดลอก: งานเบื้องหลัง (jobs), วิดีโอที่สร้างใหม่และผลเทียบ (recreations/checks) เพราะเป็นประวัติของโปรเจกต์ต้นทาง
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { paths } from './config.js';
import * as repo from './repo.js';

type Maps = { scene_id?: Map<string, string>; entity_id?: Map<string, string> };
const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as any[]);

function copyTable(table: string, from: string, to: string, maps: Maps = {}, newIds?: Map<string, string>) {
  const info = cols(table);
  const intPk = info.find((c) => c.pk === 1 && c.name === 'id' && String(c.type).toUpperCase() === 'INTEGER');
  const names = info.map((c) => c.name).filter((n) => n !== intPk?.name);
  const ins = db.prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`);
  const rows = db.prepare(`SELECT * FROM ${table} WHERE project_id = ?`).all(from) as any[];
  for (const r of rows) {
    const v = names.map((n) => {
      if (n === 'project_id') return to;
      if (n === 'id' && !intPk) { const id = repo.newId(); newIds?.set(r.id, id); return id; }
      const m = (maps as any)[n] as Map<string, string> | undefined;
      return m ? (m.get(r[n]) ?? r[n]) : r[n];
    });
    ins.run(...v);
  }
  return rows.length;
}

export function duplicateFull(id: string) {
  const copy = repo.duplicateProject(id);       // โปรเจกต์ + วิดีโอ + ช่วงวิเคราะห์ (ตรวจสิทธิ์เจ้าของด้วย)
  if (!copy) return null;
  const to = copy.id;
  try {
    db.exec('BEGIN');
    try {
      for (const t of ['frames', 'frame_set', 'frame_analysis', 'audio_analysis', 'transcript_segments']) copyTable(t, id, to);
      const sceneMap = new Map<string, string>(), entMap = new Map<string, string>();
      copyTable('scenes', id, to, {}, sceneMap);
      copyTable('entities', id, to, {}, entMap);
      const maps: Maps = { scene_id: sceneMap, entity_id: entMap };
      for (const t of ['entity_appearances', 'prompt_elements', 'prompt_outputs']) copyTable(t, id, to, maps);
      copyTable('prompt_improvements', id, to, maps, new Map());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    const src = paths.project(id), dst = paths.project(to);
    for (const d of ['frames', 'scene_thumbs', 'audio']) if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(dst, d), { recursive: true });
    if (fs.existsSync(path.join(src, 'refs'))) {
      fs.mkdirSync(path.join(dst, 'refs'), { recursive: true });
      // ภาพอ้างอิงตั้งชื่อตามรหัส entity: จับคู่ entity เดิม -> ใหม่ด้วยลำดับ ref (C1, O1…) ซึ่งคงเดิมในสำเนา
      const oldE = db.prepare('SELECT id, ref FROM entities WHERE project_id = ?').all(id) as any[];
      const newE = new Map((db.prepare('SELECT id, ref FROM entities WHERE project_id = ?').all(to) as any[]).map((e) => [e.ref, e.id]));
      for (const e of oldE) { const f = path.join(src, 'refs', `${e.id}.jpg`); const nid = newE.get(e.ref); if (nid && fs.existsSync(f)) fs.copyFileSync(f, path.join(dst, 'refs', `${nid}.jpg`)); }
    }
    return repo.getProject(to);
  } catch (e) {
    repo.deleteProject(to);
    throw e;
  }
}
