import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { paths } from '../config.js';
import * as repo from '../repo.js';
import { runFfmpeg } from '../ffmpeg.js';
import { isCancelRequested, setProgress, type JobRow } from './queue.js';

export type ExtractMode = 'interval' | 'keyframes' | 'scenes' | 'all';
export interface ExtractParams {
  mode: ExtractMode;
  interval?: number;
  threshold?: number;
  maxFrames: number;
  rangeStart: number;
  rangeEnd: number;
}

export const pad = (n: number) => String(n).padStart(6, '0');
export const framesDir = (pid: string) => path.join(paths.project(pid), 'frames');

/** ประมาณจำนวนเฟรมก่อนเริ่มงาน (ใช้แสดงผู้ใช้เพื่อควบคุมทรัพยากร) */
export function estimateFrames(p: { mode: ExtractMode; interval?: number; rangeStart: number; rangeEnd: number }, fps: number | null) {
  const span = Math.max(0, p.rangeEnd - p.rangeStart);
  switch (p.mode) {
    case 'interval': return { count: Math.floor(span / (p.interval ?? 1)) + 1, exact: false };
    case 'all': return { count: fps ? Math.round(span * fps) : null, exact: false };
    case 'keyframes': return { count: null, exact: false }; // ขึ้นกับการเข้ารหัสของไฟล์ ไม่ทราบก่อนอ่านไฟล์
    case 'scenes': return { count: null, exact: false };
  }
}

export async function runExtract(job: JobRow) {
  const params = JSON.parse(job.params) as ExtractParams;
  const pid = job.project_id;
  const project = repo.getProject(pid);
  const files = repo.getVideoFiles(pid);
  if (!project?.video || !files) throw new Error('โปรเจกต์ไม่มีวิดีโอ');
  const src = path.join(paths.project(pid), files.stored_name);
  const span = params.rangeEnd - params.rangeStart;
  if (!(span > 0)) throw new Error('ช่วงวิเคราะห์ไม่ถูกต้อง');

  const tmp = path.join(paths.project(pid), `frames.tmp-${job.id}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'full'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'thumb'), { recursive: true });

  const sel =
    params.mode === 'interval' ? `fps=1/${params.interval ?? 1},`
    : params.mode === 'scenes' ? `select=eq(n\\,0)+gt(scene\\,${params.threshold ?? 0.3}),`
    : '';
  const graph = `[0:v]${sel}showinfo,split=2[a][b];[a]scale='min(1280,iw)':-2[f];[b]scale=320:-2[t]`;
  const max = String(params.maxFrames);
  const args = [
    '-v', 'info', '-ss', String(params.rangeStart), '-t', String(span),
    ...(params.mode === 'keyframes' ? ['-skip_frame', 'nokey'] : []),
    '-i', src, '-an', '-sn', '-filter_complex', graph,
    '-map', '[f]', '-fps_mode', 'vfr', '-q:v', '3', '-frames:v', max, path.join(tmp, 'full', '%06d.jpg'),
    '-map', '[t]', '-fps_mode', 'vfr', '-q:v', '5', '-frames:v', max, path.join(tmp, 'thumb', '%06d.jpg'),
  ];

  const times: number[] = [];
  let lastPct = -1;
  try {
    await runFfmpeg(args, {
      isCancelled: () => isCancelRequested(job.id),
      onStderr: (line) => {
        if (!line.includes('Parsed_showinfo')) return;
        const m = line.match(/pts_time:\s*(-?[0-9.]+)/);
        if (m) times.push(Number(m[1]));
      },
      onTime: (sec) => {
        const pct = Math.min(95, Math.floor((sec / span) * 95));
        if (pct !== lastPct) { lastPct = pct; setProgress(job.id, pct, `กำลังแยกเฟรม (${times.length} เฟรม)`); }
      },
    });

    const n = Math.min(fs.readdirSync(path.join(tmp, 'full')).length, fs.readdirSync(path.join(tmp, 'thumb')).length, times.length);
    if (n === 0) throw new Error('ไม่พบเฟรมที่ตรงเงื่อนไข ลองลดค่า threshold หรือเปลี่ยนโหมด');
    setProgress(job.id, 97, 'กำลังบันทึกข้อมูลเฟรม');

    // ตัดไฟล์ส่วนเกินที่ ffmpeg เขียนเกินจำนวนที่ใช้ได้
    for (const d of ['full', 'thumb']) {
      for (const f of fs.readdirSync(path.join(tmp, d))) if (Number(f.slice(0, 6)) > n) fs.rmSync(path.join(tmp, d, f));
    }

    const vw = project.video.displayWidth, vh = project.video.displayHeight;
    const w = Math.min(1280, vw), h = Math.round(((vh * w) / vw) / 2) * 2;

    const final = framesDir(pid);
    fs.rmSync(final, { recursive: true, force: true });
    fs.renameSync(tmp, final);

    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM frames WHERE project_id = ?').run(pid);
      db.prepare('DELETE FROM frame_analysis WHERE project_id = ?').run(pid); // เลขเฟรมเปลี่ยน ผลวิเคราะห์เดิมใช้ไม่ได้
      const ins = db.prepare('INSERT INTO frames (project_id, idx, ts, width, height) VALUES (?,?,?,?,?)');
      for (let i = 0; i < n; i++) ins.run(pid, i + 1, Math.round((params.rangeStart + Math.max(0, times[i]!)) * 1000) / 1000, w, h);
      db.prepare(
        `INSERT INTO frame_set (project_id, mode, params, range_start, range_end, count, created_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(project_id) DO UPDATE SET mode=excluded.mode, params=excluded.params, range_start=excluded.range_start,
           range_end=excluded.range_end, count=excluded.count, created_at=excluded.created_at`,
      ).run(pid, params.mode, JSON.stringify(params), params.rangeStart, params.rangeEnd, n, repo.now());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }

    return { count: n, truncated: n >= params.maxFrames, mode: params.mode };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
