import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.js';

const run = promisify(execFile);

export interface VideoMeta {
  container: string | null;
  duration: number;
  width: number;
  height: number;
  rotation: number;
  displayWidth: number;
  displayHeight: number;
  orientation: 'landscape' | 'portrait' | 'square';
  fps: number | null;
  fpsIsVariable: boolean;
  frameCount: number | null;
  frameCountIsEstimate: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  bitRate: number | null;
  raw: unknown;
}

function parseRate(r: unknown): number | null {
  if (typeof r !== 'string') return null;
  const [a, b] = r.split('/').map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0 || a === 0) return null;
  return a / b;
}

export async function toolsAvailable() {
  const check = async (bin: string) => {
    try {
      const { stdout } = await run(bin, ['-version'], { timeout: 5000 });
      return { ok: true, version: stdout.split('\n')[0] ?? '' };
    } catch {
      return { ok: false, version: '' };
    }
  };
  const [ffmpeg, ffprobe] = await Promise.all([check(config.ffmpegBin), check(config.ffprobeBin)]);
  const scenedetect = await pythonSceneDetectAvailable();
  const whisper = await whisperAvailable();
  return { ffmpeg, ffprobe, scenedetect: { ok: scenedetect, version: scenedetect ? 'PySceneDetect + OpenCV' : '' }, whisper: { ok: whisper, version: whisper ? 'faster-whisper (โมเดลดาวน์โหลดเมื่อใช้ครั้งแรก)' : '' } };
}

/** วัดความยาวจากการ decode จริง ใช้เมื่อ container ไม่บอก duration (เช่น WebM จาก MediaRecorder) */
async function durationByDecode(file: string): Promise<number | null> {
  try {
    const { stderr } = await run(config.ffmpegBin, ['-v', 'error', '-stats', '-i', file, '-f', 'null', '-'], {
      timeout: 10 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const all = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = all.at(-1);
    if (!last) return null;
    return Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
  } catch {
    return null;
  }
}

export async function probeVideo(file: string): Promise<VideoMeta> {
  const { stdout } = await run(
    config.ffprobeBin,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 },
  );
  const probe = JSON.parse(stdout) as {
    format?: Record<string, any>;
    streams?: Array<Record<string, any>>;
  };
  const streams = probe.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v) throw new Error('ไม่พบสตรีมวิดีโอในไฟล์นี้');
  const a = streams.find((s) => s.codec_type === 'audio');

  const width = Number(v.width);
  const height = Number(v.height);
  if (!width || !height) throw new Error('อ่านขนาดภาพของวิดีโอไม่ได้');

  const sideRot = (v.side_data_list as any[] | undefined)?.find((s) => s.rotation !== undefined)?.rotation;
  const rotRaw = Number(sideRot ?? v.tags?.rotate ?? 0) || 0;
  const rotation = ((Math.round(rotRaw / 90) * 90) % 360 + 360) % 360;
  const swap = rotation === 90 || rotation === 270;
  const displayWidth = swap ? height : width;
  const displayHeight = swap ? width : height;

  let duration = Number(probe.format?.duration ?? v.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = (await durationByDecode(file)) ?? NaN;
  }
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('อ่านความยาววิดีโอไม่ได้');

  const avg = parseRate(v.avg_frame_rate);
  const rr = parseRate(v.r_frame_rate);
  const fps = avg ?? rr;
  const fpsIsVariable = avg !== null && rr !== null && Math.abs(avg - rr) / rr > 0.01;

  const nb = Number(v.nb_frames);
  const hasExactCount = Number.isFinite(nb) && nb > 0;
  const frameCount = hasExactCount ? nb : fps ? Math.round(duration * fps) : null;

  const ratio = displayWidth / displayHeight;
  const orientation = ratio > 1.05 ? 'landscape' : ratio < 0.95 ? 'portrait' : 'square';

  const br = Number(probe.format?.bit_rate);

  return {
    container: (probe.format?.format_name as string | undefined) ?? null,
    duration,
    width,
    height,
    rotation,
    displayWidth,
    displayHeight,
    orientation,
    fps,
    fpsIsVariable,
    frameCount,
    frameCountIsEstimate: !hasExactCount,
    videoCodec: v.codec_name ?? null,
    audioCodec: a?.codec_name ?? null,
    hasAudio: Boolean(a),
    bitRate: Number.isFinite(br) && br > 0 ? br : null,
    raw: probe,
  };
}

export async function makePoster(src: string, dest: string, duration: number) {
  const at = Math.min(1, duration / 2);
  await run(
    config.ffmpegBin,
    ['-v', 'error', '-y', '-ss', String(at), '-i', src, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', dest],
    { timeout: 60_000 },
  );
}

let pyCache: boolean | null = null;
export async function pythonSceneDetectAvailable(): Promise<boolean> {
  if (pyCache !== null) return pyCache;
  try {
    await run(config.pythonBin, ['-I', '-c', 'import scenedetect, cv2'], { timeout: 15000 });
    pyCache = true;
  } catch { pyCache = false; }
  return pyCache;
}

/** ดึงภาพ 1 เฟรม ณ เวลา t (วินาที) เป็น JPEG buffer (ffmpeg หมุนภาพตาม rotation ให้อัตโนมัติ) */
export async function grabFrame(src: string, t: number, maxPx = 1280): Promise<Buffer> {
  const { stdout } = await (promisify(execFile) as any)(
    config.ffmpegBin,
    ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', src, '-frames:v', '1', '-vf', `scale='min(${maxPx},iw)':-2`, '-q:v', '3', '-f', 'mjpeg', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 60_000 },
  );
  const buf = stdout as Buffer;
  if (!buf.length) throw new Error('ดึงเฟรมจากวิดีโอไม่สำเร็จ');
  return buf;
}

let whisperCache: boolean | null = null;
export async function whisperAvailable(): Promise<boolean> {
  if (whisperCache !== null) return whisperCache;
  try { await run(config.pythonBin, ['-I', '-c', 'import faster_whisper'], { timeout: 20000 }); whisperCache = true; } catch { whisperCache = false; }
  return whisperCache;
}
