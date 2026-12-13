import { Router } from 'express';
import { z } from 'zod';
import * as repo from '../repo.js';
import { duplicateFull } from '../duplicate.js';

export const projectsRouter = Router();

const nameSchema = z.string().trim().min(1, 'ชื่อโปรเจกต์ห้ามว่าง').max(120);
const createSchema = z.object({ name: nameSchema, description: z.string().trim().max(2000).optional() });
const patchSchema = z.object({ name: nameSchema.optional(), description: z.string().trim().max(2000).optional() });
const rangeSchema = z
  .object({ start: z.number().min(0).nullable(), end: z.number().min(0).nullable() })
  .refine((r) => (r.start === null) === (r.end === null), 'ต้องระบุทั้งจุดเริ่มและจุดจบ (หรือ null ทั้งคู่)')
  .refine((r) => r.start === null || r.end! > r.start!, 'จุดจบต้องมากกว่าจุดเริ่ม');

function bad(res: any, e: z.ZodError) {
  return res.status(400).json({ error: e.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง' });
}

export function loadProject(req: any, res: any, next: any) {
  if (!repo.ID_RE.test(req.params.id)) return res.status(404).json({ error: 'ไม่พบโปรเจกต์' });
  if (!repo.getProjectRow(req.params.id)) return res.status(404).json({ error: 'ไม่พบโปรเจกต์' });
  next();
}

projectsRouter.get('/projects', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : undefined;
  res.json({ projects: repo.listProjects(q) });
});

projectsRouter.post('/projects', (req, res) => {
  const r = createSchema.safeParse(req.body);
  if (!r.success) return bad(res, r.error);
  res.status(201).json({ project: repo.createProject(r.data.name, r.data.description) });
});

projectsRouter.get('/projects/:id', loadProject, (req, res) => {
  res.json({ project: repo.getProject(req.params.id) });
});

projectsRouter.patch('/projects/:id', loadProject, (req, res) => {
  const r = patchSchema.safeParse(req.body);
  if (!r.success) return bad(res, r.error);
  res.json({ project: repo.updateProject(req.params.id, r.data) });
});

projectsRouter.delete('/projects/:id', loadProject, (req, res) => {
  repo.deleteProject(req.params.id);
  res.status(204).end();
});

projectsRouter.post('/projects/:id/duplicate', loadProject, (req, res) => {
  try { res.status(201).json({ project: duplicateFull(req.params.id) }); }
  catch (e: any) { console.error('duplicate failed:', e?.message); res.status(500).json({ error: 'ทำสำเนาโปรเจกต์ไม่สำเร็จ' }); }
});

projectsRouter.put('/projects/:id/analysis-range', loadProject, (req, res) => {
  const r = rangeSchema.safeParse(req.body);
  if (!r.success) return bad(res, r.error);
  const p = repo.getProject(req.params.id)!;
  if (!p.video) return res.status(409).json({ error: 'โปรเจกต์นี้ยังไม่มีวิดีโอ' });
  if (r.data.end !== null && r.data.end > p.video.duration + 0.01) {
    return res.status(400).json({ error: 'ช่วงเวลาเกินความยาววิดีโอ' });
  }
  repo.setAnalysisRange(req.params.id, r.data.start, r.data.end);
  res.json({ project: repo.getProject(req.params.id) });
});

projectsRouter.get('/events', (_req, res) => {
  res.json({ events: repo.listEvents() });
});

projectsRouter.get('/stats', (_req, res) => {
  res.json({ stats: repo.stats() });
});
