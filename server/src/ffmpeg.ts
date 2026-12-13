import { spawn } from 'node:child_process';
import { config } from './config.js';

export class CancelledError extends Error {
  constructor() { super('cancelled'); }
}

export interface RunOpts {
  /** เรียกทุกบรรทัดของ stderr */
  onStderr?: (line: string) => void;
  /** เรียกเมื่อได้ out_time (วินาที) จาก -progress */
  onTime?: (sec: number) => void;
  isCancelled?: () => boolean;
}

export function runFfmpeg(args: string[], opts: RunOpts = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(config.ffmpegBin, ['-hide_banner', '-nostdin', '-progress', 'pipe:1', '-nostats', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let errTail: string[] = [];
    let outBuf = '', errBuf = '';
    let cancelled = false;
    const timer = setInterval(() => {
      if (opts.isCancelled?.()) { cancelled = true; p.kill('SIGKILL'); }
    }, 400);

    p.stdout.on('data', (d) => {
      outBuf += d.toString();
      let i;
      while ((i = outBuf.indexOf('\n')) >= 0) {
        const line = outBuf.slice(0, i).trim(); outBuf = outBuf.slice(i + 1);
        const m = line.match(/^out_time_us=(\d+)/) ?? line.match(/^out_time_ms=(\d+)/);
        if (m) opts.onTime?.(Number(m[1]) / 1e6);
      }
    });
    p.stderr.on('data', (d) => {
      errBuf += d.toString();
      let i;
      while ((i = errBuf.search(/[\r\n]/)) >= 0) {
        const line = errBuf.slice(0, i); errBuf = errBuf.slice(i + 1);
        if (!line) continue;
        opts.onStderr?.(line);
        if (!line.includes('showinfo')) { errTail.push(line); if (errTail.length > 12) errTail.shift(); }
      }
    });
    p.on('error', (e) => { clearInterval(timer); reject(new Error(`เรียก ffmpeg ไม่ได้: ${e.message}`)); });
    p.on('close', (code) => {
      clearInterval(timer);
      if (cancelled) return reject(new CancelledError());
      if (code === 0) return resolve();
      reject(new Error(`ffmpeg ล้มเหลว (exit ${code}): ${errTail.slice(-4).join(' | ')}`));
    });
  });
}
