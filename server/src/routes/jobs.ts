import { Router } from 'express';
import * as repo from '../repo.js';
import * as q from '../jobs/queue.js';
import { loadProject } from './projects.js';

export const jobsRouter = Router();

jobsRouter.get('/projects/:id/jobs', loadProject, (req, res) => {
  res.json({ jobs: q.listJobs(req.params.id).map(q.mapJob) });
});

jobsRouter.get('/jobs/:jid', (req, res) => {
  const j = repo.ID_RE.test(req.params.jid) ? q.getJob(req.params.jid) : undefined;
  if (!j || !repo.getProjectRow(j.project_id)) return res.status(404).json({ error: 'ไม่พบงาน' });
  res.json({ job: q.mapJob(j) });
});

jobsRouter.post('/jobs/:jid/cancel', (req, res) => {
  const j = repo.ID_RE.test(req.params.jid) ? q.getJob(req.params.jid) : undefined;
  if (!j || !repo.getProjectRow(j.project_id)) return res.status(404).json({ error: 'ไม่พบงาน' });
  const r = q.requestCancel(j.id);
  res.json({ result: r, job: q.mapJob(q.getJob(j.id)!) });
});
