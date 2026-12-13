import { Router } from 'express';
import { db } from '../db.js';
import { paths } from '../config.js';
import * as repo from '../repo.js';
import * as sr from '../scenesRepo.js';
import * as tr from '../transcriptRepo.js';
import * as en from '../entities.js';
import * as ps from '../prompts/service.js';
import { getAdapter } from '../prompts/adapters.js';
import { loadProject } from './projects.js';
import fs from 'node:fs';
import path from 'node:path';

export const timelineRouter = Router();

/** ข้อมูลรวมทุกแทร็กสำหรับ Timeline Editor — อ่านจากตารางจริงทั้งหมด การแก้ไขทำผ่าน endpoint เดิมของแต่ละส่วน */
timelineRouter.get('/projects/:id/timeline', loadProject, (req, res) => {
  const pid = req.params.id; const p = repo.getProject(pid)!;
  if (!p.video) return res.status(409).json({ error: 'โปรเจกต์นี้ยังไม่มีวิดีโอ' });
  const platform = typeof req.query.platform === 'string' && getAdapter(req.query.platform) ? req.query.platform : 'generic';
  const analyzed = new Set((db.prepare('SELECT DISTINCT frame_idx FROM frame_analysis WHERE project_id = ?').all(pid) as any[]).map((r) => r.frame_idx));
  const frameRows = db.prepare('SELECT idx, ts FROM frames WHERE project_id = ? ORDER BY ts').all(pid) as any[];
  const scenes = sr.listScenes(pid).map(sr.mapScene);
  const prompts = new Map(ps.overview(pid, platform).map((o) => [o.sceneId, o]));
  const entities = (kind: 'character' | 'object') => en.listEntities(pid, kind).map(en.mapEntity).map((e) => ({
    id: e.id, ref: e.ref, name: e.name, hasReference: fs.existsSync(path.join(paths.project(pid), 'refs', `${e.id}.jpg`)),
    spans: e.appearances.filter((a) => a.sceneIdx !== null).map((a) => ({ sceneId: a.sceneId, start: a.start as number, end: a.end as number })),
  }));
  res.json({
    duration: p.video.duration, hasAudio: !!p.video.hasAudio, platform,
    frames: { total: frameRows.length, times: (frameRows.length > 3000 ? frameRows.filter((_, i) => i % Math.ceil(frameRows.length / 3000) === 0) : frameRows).map((f) => f.ts as number), downsampled: frameRows.length > 3000, analyzed: frameRows.filter((f) => analyzed.has(f.idx)).length },
    scenes: scenes.map((s) => {
      const o = prompts.get(s.id);
      return { id: s.id, idx: s.idx, start: s.start, end: s.end, transition: s.transition, description: String(s.data.description ?? ''), prompt: o?.output ? { text: o.output.prompt, edited: o.output.edited, stale: !!(o.output as any).stale, pendingImprovement: !!o.pendingImprovement } : null };
    }),
    characters: entities('character'), objects: entities('object'),
    transcript: tr.listSegs(pid).map(tr.mapSeg),
  });
});
