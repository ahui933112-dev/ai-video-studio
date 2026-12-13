import { Router, type Response } from 'express';
import { ZipArchive } from 'archiver';
import { z } from 'zod';
import { loadProject } from './projects.js';
import * as ex from '../exporter/build.js';

export const exportRouter = Router();
const fail = (res: Response, e: any) => {
  if (e instanceof ex.ExportError) return res.status(e.status).json({ error: e.message });
  console.error('export failed:', e?.message); return res.status(500).json({ error: 'ส่งออกไม่สำเร็จ' });
};
// ชื่อไฟล์ใน header: ใช้ RFC 5987 (ภาษาไทยได้ ไม่มีอักขระควบคุม/เครื่องหมายคำพูด)
const disp = (name: string) => `attachment; filename="export.${name.split('.').pop()}"; filename*=UTF-8''${encodeURIComponent(name)}`;

exportRouter.get('/projects/:id/export/manifest', loadProject, (req, res) => { try { res.json(ex.manifest(req.params.id)); } catch (e) { fail(res, e); } });

const fileQ = z.object({ item: z.string().max(30), format: z.string().max(10), platform: z.string().max(30).default('generic'), inline: z.enum(['0', '1']).default('0') });
exportRouter.get('/projects/:id/export/file', loadProject, (req, res) => {
  const q = fileQ.safeParse(req.query); if (!q.success) return res.status(400).json({ error: 'พารามิเตอร์ไม่ถูกต้อง' });
  try {
    const f = ex.single(req.params.id, q.data.item, q.data.format, q.data.platform);
    res.setHeader('Content-Type', f.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
    if (q.data.inline !== '1') res.setHeader('Content-Disposition', disp(f.name));
    res.send(f.text);
  } catch (e) { fail(res, e); }
});

const zipQ = z.object({ items: z.string().max(200).optional(), video: z.enum(['0', '1']).default('0') });
exportRouter.get('/projects/:id/export/zip', loadProject, (req, res) => {
  const q = zipQ.safeParse(req.query); if (!q.success) return res.status(400).json({ error: 'พารามิเตอร์ไม่ถูกต้อง' });
  const items = (q.data.items ? q.data.items.split(',') : ex.ITEMS) as string[];
  if (!items.length || items.some((i) => !(ex.ITEMS as string[]).includes(i))) return res.status(400).json({ error: 'รายการส่งออกไม่ถูกต้อง' });
  let b: ReturnType<typeof ex.bundle>;
  try { b = ex.bundle(req.params.id, items as ex.Item[], { video: q.data.video === '1' }); } catch (e) { return fail(res, e); }
  if (b.files.length <= 2) return res.status(409).json({ error: 'ยังไม่มีข้อมูลที่ส่งออกได้ในรายการที่เลือก: ' + b.skipped.map((s) => `${s.item} (${s.reason})`).join('; ') });
  res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', disp(b.zipName)); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  for (const f of b.files) { if (f.file) zip.file(f.file, { name: f.name }); else zip.append(Buffer.from(f.text ?? '', 'utf8'), { name: f.name }); }
  zip.finalize();
});
