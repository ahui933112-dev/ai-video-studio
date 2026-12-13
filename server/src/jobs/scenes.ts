import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../db.js';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import { runFfmpeg } from '../ffmpeg.js';
import { CancelledError } from '../ffmpeg.js';
import { isCancelRequested, setProgress, type JobRow } from './queue.js';

export interface SceneParams {
  method: 'pyscenedetect' | 'ffmpeg';
  detector?: 'content' | 'adaptive';
  threshold: number;
  minSceneLen: number;
  rangeStart: number;
  rangeEnd: number;
  replace: boolean;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(here, '../../py/detect_scenes.py');

function pyDetect(src: string, p: SceneParams, job: JobRow): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn(config.pythonBin, [
      '-I', SCRIPT, '--input', src, '--start', String(p.rangeStart), '--end', String(p.rangeEnd),
      '--threshold', String(p.threshold), '--min-scene-len', String(p.minSceneLen), '--detector', p.detector ?? 'content',
    ]);
    let out = '', err = '', buf = '';
    const timer = setInterval(() => { if (isCancelRequested(job.id)) { proc.kill('SIGKILL'); reject(new CancelledError()); } }, 400);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      for (const line of buf.split('\n').slice(0, -1)) {
        const m = line.match(/^PROGRESS (\d+)/);
        if (m) setProgress(job.id, Number(m[1]) * 0.9, 'กำลังตรวจจับ Scene (PySceneDetect)');
        else if (line.trim()) err += line + '\n';
      }
      buf = buf.slice(buf.lastIndexOf('\n') + 1);
    });
    proc.on('error', (e) => { clearInterval(timer); reject(new Error(`เรียก Python ไม่ได้: ${e.message}`)); });
    proc.on('close', (code) => {
      clearInterval(timer);
      if (code !== 0) return reject(new Error(`PySceneDetect ล้มเหลว: ${err.trim().split('\n').slice(-2).join(' | ') || 'exit ' + code}`));
      try { resolve((JSON.parse(out) as { cuts: number[] }).cuts); } catch { reject(new Error('อ่านผลจาก PySceneDetect ไม่ได้')); }
    });
  });
}

async function ffmpegDetect(src: string, p: SceneParams, job: JobRow): Promise<number[]> {
  const span = p.rangeEnd - p.rangeStart;
  const cuts: number[] = [];
  await runFfmpeg(
    ['-v', 'info', '-ss', String(p.rangeStart), '-t', String(span), '-i', src, '-an', '-vf', `select=gt(scene\\,${p.threshold}),showinfo`, '-f', 'null', '-'],
    {
      isCancelled: () => isCancelRequested(job.id),
      onStderr: (l) => { const m = l.includes('Parsed_showinfo') && l.match(/pts_time:\s*([0-9.]+)/); if (m) cuts.push(Math.round((p.rangeStart + Number(m[1])) * 1000) / 1000); },
      onTime: (s) => setProgress(job.id, Math.min(90, (s / span) * 90), 'กำลังตรวจจับ Scene (FFmpeg)'),
    },
  );
  // กรอง Scene ที่สั้นกว่า minSceneLen
  const out: number[] = [];
  let prev = p.rangeStart;
  for (const c of cuts) if (c - prev >= p.minSceneLen && p.rangeEnd - c >= p.minSceneLen) { out.push(c); prev = c; }
  return out;
}

export function hasManualScenes(pid: string): boolean {
  return !!db.prepare("SELECT 1 FROM scenes WHERE project_id = ? AND source != 'auto' LIMIT 1").get(pid);
}

export async function runDetectScenes(job: JobRow) {
  const p = JSON.parse(job.params) as SceneParams;
  const pid = job.project_id;
  const files = repo.getVideoFiles(pid);
  if (!files) throw new Error('โปรเจกต์ไม่มีวิดีโอ');
  const src = path.join(paths.project(pid), files.stored_name);

  const cuts = p.method === 'pyscenedetect' ? await pyDetect(src, p, job) : await ffmpegDetect(src, p, job);
  setProgress(job.id, 95, 'กำลังบันทึก Scene');

  const bounds = [p.rangeStart, ...cuts, p.rangeEnd];
  const t = repo.now();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM scenes WHERE project_id = ?').run(pid);
    // Scene เดิมถูกแทนที่หมด: ข้อมูลที่ผูกกับ Scene เดิมใช้ไม่ได้อีก (frame_analysis ผูกกับเฟรมจึงคงไว้)
    for (const tb of ['entity_appearances', 'prompt_elements', 'prompt_outputs', 'prompt_improvements']) db.prepare(`DELETE FROM ${tb} WHERE project_id = ?`).run(pid);
    const ins = db.prepare('INSERT INTO scenes (id, project_id, idx, start_ts, end_ts, transition, source, data, updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
    for (let i = 0; i < bounds.length - 1; i++) {
      ins.run(repo.newId(), pid, i, bounds[i]!, bounds[i + 1]!, i === 0 ? 'start' : 'cut', 'auto',
        JSON.stringify({ detection: { method: p.method, detector: p.method === 'pyscenedetect' ? p.detector ?? 'content' : undefined, threshold: p.threshold } }), t);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { scenes: bounds.length - 1, cuts };
}
