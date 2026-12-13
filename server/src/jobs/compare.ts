import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import { CancelledError } from '../ffmpeg.js';
import { isCancelRequested, setProgress, type JobRow } from './queue.js';
import { listScenes } from '../scenesRepo.js';
import { buildReport } from '../checker/report.js';
import * as cr from '../checker/repo.js';

export interface CompareParams { recreationId: string; samples: number; offset: number }
const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(here, '../../py/compare.py');

export async function runCompare(job: JobRow) {
  const p = JSON.parse(job.params) as CompareParams;
  const proj = repo.getProject(job.project_id); const v = repo.getVideoFiles(job.project_id);
  if (!proj?.video || !v) throw new Error('โปรเจกต์ไม่มีวิดีโอต้นฉบับ');
  const rec = cr.getRec(job.project_id, p.recreationId);
  if (!rec) throw new Error('ไม่พบวิดีโอที่สร้างใหม่ (อาจถูกลบแล้ว)');
  const scenes = listScenes(job.project_id);
  if (!scenes.length) throw new Error('ยังไม่มี Scene');
  const tmpDir = path.join(paths.tmp(), `cmp-${job.id}`); fs.mkdirSync(tmpDir, { recursive: true });
  const scFile = path.join(tmpDir, 'scenes.json');
  fs.writeFileSync(scFile, JSON.stringify(scenes.map((s) => ({ id: s.id, idx: s.idx, start: s.start_ts, end: s.end_ts }))));
  const outDir = path.join(tmpDir, 'out');
  try {
    const raw = await new Promise<any>((resolve, reject) => {
      const args = ['-I', SCRIPT, '--orig', path.join(paths.project(job.project_id), v.stored_name), '--rec', path.join(cr.recDir(job.project_id), rec.stored_name),
        '--scenes', scFile, '--out', outDir, '--samples', String(p.samples), '--offset', String(p.offset), '--ffmpeg', config.ffmpegBin,
        '--orig-audio', proj.video!.hasAudio ? '1' : '0', '--rec-audio', rec.has_audio ? '1' : '0'];
      const proc = spawn(config.pythonBin, args);
      let out = '', err = '', buf = '';
      const timer = setInterval(() => { if (isCancelRequested(job.id)) { proc.kill('SIGKILL'); reject(new CancelledError()); } }, 400);
      proc.stdout.on('data', (d) => (out += d));
      proc.stderr.on('data', (d) => {
        buf += d.toString();
        for (const line of buf.split('\n').slice(0, -1)) {
          const m = line.match(/^PROGRESS (\d+)/);
          if (m) setProgress(job.id, Math.min(95, Number(m[1]) * 0.95), 'กำลังเทียบเฟรมรายฉาก');
          else if (line.trim()) err += line + '\n';
        }
        buf = buf.slice(buf.lastIndexOf('\n') + 1);
      });
      proc.on('error', (e) => { clearInterval(timer); reject(new Error(`เรียก Python ไม่ได้: ${e.message}`)); });
      proc.on('close', (code) => {
        clearInterval(timer);
        if (code !== 0) return reject(new Error(`เทียบวิดีโอไม่สำเร็จ: ${err.trim().split('\n').slice(-2).join(' | ') || 'exit ' + code} (ต้องติดตั้ง Python + opencv-python + numpy)`));
        try { resolve(JSON.parse(out)); } catch { reject(new Error('อ่านผลการเทียบไม่ได้')); }
      });
    });
    const o = proj.video!;
    const report = buildReport({
      raw: raw.scenes, durOrig: raw.durOrig, durRec: raw.durRec, origAspect: raw.origAspect, recAspect: raw.recAspect, offset: p.offset,
      orig: { width: o.displayWidth, height: o.displayHeight, fps: o.fps, hasAudio: !!o.hasAudio }, rec: { width: rec.width, height: rec.height, fps: rec.fps, hasAudio: !!rec.has_audio },
    });
    const result = { ...report, engine: `OpenCV ${raw.cv2}`, samples: p.samples, recreation: cr.mapRec(rec) };
    const cid = cr.saveCheck(job.project_id, rec.id, p, result);
    const dest = cr.checkDir(job.project_id, cid); fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(outDir, dest);
    repo.logEvent(job.project_id, proj.name, 'checker', 'success', `เทียบวิดีโอที่สร้างใหม่ ${rec.original_name}: ${report.overall ?? '-'} / 100`);
    setProgress(job.id, 100, 'เสร็จสิ้น');
    return { checkId: cid, overall: report.overall };
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}
