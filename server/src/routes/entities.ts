import { Router } from 'express';
import { z } from 'zod';
import * as ent from '../entities.js';
import * as repo from '../repo.js';
import fs from 'node:fs';
import nodePath from 'node:path';
import sharp from 'sharp';
import { db } from '../db.js';
import { paths } from '../config.js';
import { framesDir, pad } from '../jobs/extract.js';
import { loadProject } from './projects.js';

const refFile = (pid: string, eid: string) => nodePath.join(paths.project(pid), 'refs', `${eid}.jpg`);
const cropSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.02).max(1), h: z.number().min(0.02).max(1) });

export const entitiesRouter = Router();

for (const [path, kind] of [['characters', 'character'], ['objects', 'object']] as const) {
  entitiesRouter.get(`/projects/:id/${path}`, loadProject, (req, res) => {
    res.json({ entities: ent.listEntities(req.params.id, kind).map(ent.mapEntity) });
  });

  entitiesRouter.post(`/projects/:id/${path}`, loadProject, (req, res) => {
    const r = z.object({ name: z.string().trim().min(1).max(100), data: z.record(z.string().max(1000)).optional() }).safeParse(req.body);
    if (!r.success) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    res.status(201).json({ entity: ent.mapEntity(ent.createEntity(req.params.id, kind, r.data.name, r.data.data ?? {}, 'manual')) });
  });

  entitiesRouter.patch(`/projects/:id/${path}/:eid`, loadProject, (req, res) => {
    const r = z.object({ name: z.string().trim().min(1).max(100).optional(), data: z.record(z.string().max(2000)).optional() }).safeParse(req.body);
    if (!r.success || !repo.ID_RE.test(req.params.eid)) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    const e = ent.updateEntity(req.params.id, req.params.eid, r.data);
    if (!e || e.kind !== kind) return res.status(404).json({ error: 'ไม่พบรายการ' });
    res.json({ entity: ent.mapEntity(e) });
  });

  entitiesRouter.delete(`/projects/:id/${path}/:eid`, loadProject, (req, res) => {
    const e = repo.ID_RE.test(req.params.eid) ? ent.getEntity(req.params.id, req.params.eid) : undefined;
    if (!e || e.kind !== kind) return res.status(404).json({ error: 'ไม่พบรายการ' });
    ent.deleteEntity(req.params.id, e.id);
    fs.rmSync(refFile(req.params.id, e.id), { force: true });
    res.status(204).end();
  });

  // ภาพอ้างอิง: ครอปจากเฟรมต้นฉบับของวิดีโอเท่านั้น (ไม่ใช่ภาพที่ AI สร้าง)
  entitiesRouter.post(`/projects/:id/${path}/:eid/reference`, loadProject, async (req, res) => {
    const r = z.object({ frameIdx: z.number().int().min(1), crop: cropSchema.optional() }).safeParse(req.body);
    const e = repo.ID_RE.test(req.params.eid) ? ent.getEntity(req.params.id, req.params.eid) : undefined;
    if (!r.success) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    if (!e || e.kind !== kind) return res.status(404).json({ error: 'ไม่พบรายการ' });
    const fr = db.prepare('SELECT ts FROM frames WHERE project_id = ? AND idx = ?').get(req.params.id, r.data.frameIdx) as any;
    const src = nodePath.join(framesDir(req.params.id), 'full', `${pad(r.data.frameIdx)}.jpg`);
    if (!fr || !fs.existsSync(src)) return res.status(404).json({ error: 'ไม่พบเฟรมนี้ (ต้องแยกเฟรมก่อน)' });
    try {
      const meta = await sharp(src).metadata();
      const W = meta.width ?? 0, H = meta.height ?? 0;
      let img = sharp(src);
      const c = r.data.crop;
      if (c) {
        const left = Math.min(W - 8, Math.round(c.x * W)), top = Math.min(H - 8, Math.round(c.y * H));
        const width = Math.max(8, Math.min(W - left, Math.round(c.w * W))), height = Math.max(8, Math.min(H - top, Math.round(c.h * H)));
        img = img.extract({ left, top, width, height });
      }
      fs.mkdirSync(nodePath.dirname(refFile(req.params.id, e.id)), { recursive: true });
      await img.resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(refFile(req.params.id, e.id));
      const d = JSON.parse(e.data);
      d.reference = { frameIdx: r.data.frameIdx, ts: fr.ts, crop: c ?? null, source: 'video-frame' };
      db.prepare('UPDATE entities SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), repo.now(), e.id);
      res.json({ entity: ent.mapEntity(ent.getEntity(req.params.id, e.id)!) });
    } catch (err: any) { res.status(500).json({ error: 'สร้างภาพอ้างอิงไม่สำเร็จ: ' + String(err.message).slice(0, 200) }); }
  });

  entitiesRouter.get(`/projects/:id/${path}/:eid/reference`, loadProject, (req, res) => {
    const f = repo.ID_RE.test(req.params.eid) ? refFile(req.params.id, req.params.eid) : '';
    if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'ยังไม่มีภาพอ้างอิง' });
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.type('image/jpeg').sendFile(f);
  });

  entitiesRouter.delete(`/projects/:id/${path}/:eid/reference`, loadProject, (req, res) => {
    const e = repo.ID_RE.test(req.params.eid) ? ent.getEntity(req.params.id, req.params.eid) : undefined;
    if (!e || e.kind !== kind) return res.status(404).json({ error: 'ไม่พบรายการ' });
    fs.rmSync(refFile(req.params.id, e.id), { force: true });
    const d = JSON.parse(e.data); delete d.reference;
    db.prepare('UPDATE entities SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), repo.now(), e.id);
    res.status(204).end();
  });

  entitiesRouter.post(`/projects/:id/${path}/:eid/merge`, loadProject, (req, res) => {
    const r = z.object({ into: z.string() }).safeParse(req.body);
    if (!r.success || !repo.ID_RE.test(req.params.eid) || !repo.ID_RE.test(r.data.into)) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    const before = ent.getEntity(req.params.id, r.data.into);
    const hadRef = !!before && fs.existsSync(refFile(req.params.id, before.id));
    const e = ent.mergeEntities(req.params.id, req.params.eid, r.data.into);
    if (!e || e.kind !== kind) return res.status(400).json({ error: 'รวมไม่ได้ (ต้องเป็นชนิดเดียวกันและคนละรายการ)' });
    const from = refFile(req.params.id, req.params.eid);
    if (fs.existsSync(from)) { if (!hadRef) { fs.mkdirSync(nodePath.dirname(refFile(req.params.id, e.id)), { recursive: true }); fs.renameSync(from, refFile(req.params.id, e.id)); } else fs.rmSync(from, { force: true }); }
    if (!fs.existsSync(refFile(req.params.id, e.id))) { const d = JSON.parse(e.data); if (d.reference) { delete d.reference; db.prepare('UPDATE entities SET data = ? WHERE id = ?').run(JSON.stringify(d), e.id); } }
    res.json({ entity: ent.mapEntity(e) });
  });
}
