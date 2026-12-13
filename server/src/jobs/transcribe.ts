import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../db.js';
import { config, paths } from '../config.js';
import * as repo from '../repo.js';
import { CancelledError, runFfmpeg } from '../ffmpeg.js';
import { isCancelRequested, setProgress, type JobRow } from './queue.js';
import { cancelSignal } from './aiCommon.js';
import { getProvider, listProviders, type ProviderRow } from '../ai/providers.js';
import { minuteWaitMs, quotaStatus, recordUsage } from '../ai/usage.js';
import { ProviderError } from '../ai/adapters.js';
import { transcribeChunk, type AsrSegment } from '../ai/transcribeApi.js';

export const WHISPER_MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3', 'distil-large-v3'] as const;
export const CHUNK_SEC = 480;

export interface TranscribeParams {
  engine: 'local' | 'api'; providerId?: string | null; approvedProviders: string[]; localModel: string;
  language: string | null; rangeStart: number; rangeEnd: number; detectSilence: boolean;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(here, '../../py/transcribe.py');
export const audioDir = (pid: string) => path.join(paths.project(pid), 'audio');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Provider ที่ถอดเสียงได้: openai_compat + ตั้ง audio_model แล้ว; paid ต้องอนุมัติ; ไม่เกินโควตา */
export function asrCandidates(providerId: string | null | undefined, approved: string[]) {
  const reasons: string[] = []; let list: ProviderRow[] = [];
  for (const p of listProviders()) {
    if (!p.enabled) continue;
    if (p.kind !== 'openai_compat') { reasons.push(`${p.name}: ชนิด ${p.kind} ไม่รองรับการถอดเสียงแบบ /audio/transcriptions`); continue; }
    if (!p.audio_model) { reasons.push(`${p.name}: ยังไม่ได้ตั้ง “โมเดลถอดเสียง” (เช่น whisper-1, whisper-large-v3)`); continue; }
    if (p.tier === 'paid' && !approved.includes(p.id)) { reasons.push(`${p.name}: มีค่าใช้จ่าย ยังไม่ได้รับการอนุมัติสำหรับงานนี้`); continue; }
    if (quotaStatus(p).reached) { reasons.push(`${p.name}: ถึงโควตารายวันที่ตั้งไว้`); continue; }
    list.push(p);
  }
  if (providerId) { const f = list.find((p) => p.id === providerId); list = f ? [f, ...list.filter((x) => x !== f)] : list; }
  return { list, reasons };
}

function extractWav(src: string, out: string, p: TranscribeParams, job: JobRow) {
  const span = p.rangeEnd - p.rangeStart;
  return runFfmpeg(['-y', '-ss', String(p.rangeStart), '-t', String(span), '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out], {
    isCancelled: () => isCancelRequested(job.id),
    onTime: (s) => setProgress(job.id, Math.min(12, (s / span) * 12), 'กำลังแยกเสียงจากวิดีโอ'),
  });
}

/** ตรวจช่วงเงียบด้วย FFmpeg silencedetect (ข้อเท็จจริงจากสัญญาณเสียง ไม่ใช่การเดา) */
async function detectSilence(wav: string, span: number, job: JobRow): Promise<{ start: number; end: number }[]> {
  const out: { start: number; end: number }[] = []; let open: number | null = null;
  await runFfmpeg(['-i', wav, '-af', 'silencedetect=noise=-35dB:d=0.5', '-f', 'null', '-'], {
    isCancelled: () => isCancelRequested(job.id),
    onStderr: (l) => {
      const a = l.match(/silence_start:\s*(-?[0-9.]+)/); const b = l.match(/silence_end:\s*([0-9.]+)/);
      if (a) open = Math.max(0, Number(a[1]));
      if (b && open !== null) { out.push({ start: open, end: Math.min(span, Number(b[1])) }); open = null; }
    },
    onTime: (s) => setProgress(job.id, 12 + Math.min(8, (s / span) * 8), 'กำลังตรวจช่วงเงียบ'),
  });
  if (open !== null && span - open >= 0.5) out.push({ start: open, end: span });
  return out.filter((s) => s.end - s.start >= 0.5);
}

function localAsr(wav: string, p: TranscribeParams, job: JobRow, onSeg: (s: AsrSegment) => void): Promise<{ language: string | null }> {
  return new Promise((resolve, reject) => {
    if (!(WHISPER_MODELS as readonly string[]).includes(p.localModel)) return reject(new Error('ชื่อโมเดล Whisper ไม่ถูกต้อง'));
    fs.mkdirSync(path.join(paths.models(), 'whisper'), { recursive: true });
    const proc = spawn(config.pythonBin, ['-I', SCRIPT, '--audio', wav, '--model', p.localModel, '--language', p.language ?? '', '--download-root', path.join(paths.models(), 'whisper')]);
    let buf = '', errBuf = '', err = '', lang: string | null = null;
    const timer = setInterval(() => { if (isCancelRequested(job.id)) { proc.kill('SIGKILL'); reject(new CancelledError()); } }, 400);
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
        try { const j = JSON.parse(line); if (j.seg) onSeg({ start: j.seg.start, end: j.seg.end, text: j.seg.text, noSpeechProb: j.seg.noSpeechProb }); if (j.done) lang = j.language ?? null; } catch { /* ignore */ }
      }
    });
    proc.stderr.on('data', (d) => {
      errBuf += d.toString(); let i;
      while ((i = errBuf.indexOf('\n')) >= 0) {
        const line = errBuf.slice(0, i).trim(); errBuf = errBuf.slice(i + 1);
        const m = line.match(/^PROGRESS (\d+)/);
        if (m) setProgress(job.id, 20 + Number(m[1]) * 0.75, 'กำลังถอดเสียง (Whisper ในเครื่อง)'); else if (line) err += line + '\n';
      }
    });
    proc.on('error', (e) => { clearInterval(timer); reject(new Error(`เรียก Python ไม่ได้: ${e.message}`)); });
    proc.on('close', (code) => {
      clearInterval(timer);
      if (code === 0) return resolve({ language: lang });
      if (code === 2) return reject(new Error('ยังไม่ได้ติดตั้ง faster-whisper บนเซิร์ฟเวอร์ (pip install faster-whisper) หรือเลือกถอดเสียงผ่าน API'));
      if (code === 3) return reject(new Error(`โหลดโมเดล Whisper “${p.localModel}” ไม่ได้ — การใช้ครั้งแรกต้องดาวน์โหลดโมเดลจาก Hugging Face (ต้องต่ออินเทอร์เน็ตและมีพื้นที่ว่าง) รายละเอียด: ${err.trim().split('\n').pop()?.slice(0, 260)}`));
      reject(new Error(`Whisper ล้มเหลว: ${err.trim().split('\n').slice(-2).join(' | ') || 'exit ' + code}`));
    });
  });
}

export async function runTranscribe(job: JobRow) {
  const p = JSON.parse(job.params) as TranscribeParams;
  const pid = job.project_id;
  const f = repo.getVideoFiles(pid);
  const pr = repo.getProject(pid);
  if (!f || !pr?.video) throw new Error('โปรเจกต์นี้ยังไม่มีวิดีโอ');
  if (!pr.video.hasAudio) throw new Error('วิดีโอนี้ไม่มีแทร็กเสียง จึงไม่มีอะไรให้ถอด');
  const src = path.join(paths.project(pid), f.stored_name);
  const dir = audioDir(pid); fs.mkdirSync(dir, { recursive: true });
  const wav = path.join(dir, 'speech.wav');
  const span = p.rangeEnd - p.rangeStart;
  const cs = cancelSignal(job.id);
  try {
    setProgress(job.id, 1, 'กำลังแยกเสียงจากวิดีโอ');
    await extractWav(src, wav, p, job);
    cs.check();
    const silences = p.detectSilence ? await detectSilence(wav, span, job) : [];
    cs.check();

    const speech: AsrSegment[] = []; let language: string | null = p.language; let model = ''; let providerName: string | null = null;
    let partial = false; let note: string | null = null;
    if (p.engine === 'local') {
      model = `faster-whisper ${p.localModel}`;
      const r = await localAsr(wav, p, job, (s) => speech.push(s));
      language = r.language ?? language;
    } else {
      const { list, reasons } = asrCandidates(p.providerId, p.approvedProviders);
      if (!list.length) throw new Error('ไม่มี Provider ที่ใช้ถอดเสียงได้: ' + (reasons.join('; ') || 'ยังไม่ได้ตั้งค่า'));
      const chunks = Math.ceil(span / CHUNK_SEC);
      let used: ProviderRow | null = null;
      for (let c = 0; c < chunks; c++) {
        cs.check();
        const c0 = c * CHUNK_SEC; const clen = Math.min(CHUNK_SEC, span - c0);
        const chunkFile = path.join(dir, `chunk_${c}.mp3`);
        await runFfmpeg(['-y', '-ss', String(c0), '-t', String(clen), '-i', wav, '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k', chunkFile], { isCancelled: () => isCancelRequested(job.id) });
        const audio = fs.readFileSync(chunkFile); fs.rmSync(chunkFile, { force: true });
        let done = false; let lastErr = '';
        const prefer = used as ProviderRow | null;
        const order: ProviderRow[] = prefer ? [prefer, ...list.filter((x) => x.id !== prefer.id)] : list;
        for (const prov of order) {
          if (quotaStatus(prov).reached) { lastErr = `${prov.name}: ถึงโควตารายวัน`; continue; }
          const wait = minuteWaitMs(prov); if (wait > 0) await sleep(wait);
          cs.check();
          try {
            const r = await transcribeChunk(prov, audio, `chunk_${c}.mp3`, 'audio/mpeg', { language: p.language, signal: cs.signal });
            recordUsage({ providerId: prov.id, providerName: prov.name, projectId: pid, purpose: 'transcribe', model: prov.audio_model, ok: true });
            for (const s of r.segments) {
              const st = s.end < 0 ? 0 : s.start; const en = s.end < 0 ? clen : s.end;
              speech.push({ start: c0 + st, end: c0 + Math.max(en, st), text: s.text, noSpeechProb: s.noSpeechProb });
            }
            language = r.language ?? language; used = prov; model = prov.audio_model ?? ''; providerName = prov.name; done = true; break;
          } catch (e: any) {
            cs.check();
            recordUsage({ providerId: prov.id, providerName: prov.name, projectId: pid, purpose: 'transcribe', model: prov.audio_model, ok: false, error: e.message });
            lastErr = e.message;
            if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) throw new Error(`Provider ปฏิเสธการเข้าถึง: ${e.message}`);
          }
        }
        if (!done) {
          if (speech.length === 0 && c === 0) throw new Error(`ถอดเสียงไม่สำเร็จ: ${lastErr}`);
          partial = true; note = `ถอดได้ ${c}/${chunks} ช่วง (ช่วงละ ${CHUNK_SEC / 60} นาที) แล้วหยุด: ${lastErr}`; break;
        }
        setProgress(job.id, 20 + ((c + 1) / chunks) * 75, `กำลังถอดเสียงผ่าน API (${c + 1}/${chunks})`);
      }
    }
    cs.check();
    // ตัด segment ที่ผู้ให้บริการบอกว่าน่าจะไม่ใช่เสียงพูด (กัน hallucination ช่วงเงียบ)
    const kept = speech.filter((s) => s.text && !(s.noSpeechProb != null && s.noSpeechProb > 0.85));
    const dropped = speech.length - kept.length;

    // บันทึก: แทนที่ผลอัตโนมัติเดิม แต่คงรายการที่ผู้ใช้เพิ่ม/แก้ไว้
    const rs = p.rangeStart;
    db.exec('BEGIN');
    try {
      db.prepare("DELETE FROM transcript_segments WHERE project_id = ? AND source IN ('asr','detected') AND edited = 0").run(pid);
      const ins = db.prepare('INSERT INTO transcript_segments (project_id, start_ts, end_ts, kind, speaker, text, source) VALUES (?,?,?,?,?,?,?)');
      const sp = kept.map((s) => [Math.round((rs + s.start) * 1000) / 1000, Math.round((rs + Math.min(s.end, span)) * 1000) / 1000, s.text] as const)
        .filter((s) => s[1] > s[0] || s[2]);
      for (const [a, b, t] of sp) ins.run(pid, a, Math.max(b, a), 'speech', null, t, 'asr');
      for (const s of silences) ins.run(pid, Math.round((rs + s.start) * 1000) / 1000, Math.round((rs + s.end) * 1000) / 1000, 'silence', null, '', 'detected');
      // ช่วงที่มีเสียงแต่ไม่ใช่เสียงพูดและไม่เงียบ: ระบุเป็น “เสียงอื่น (ยังไม่จำแนก)” ไม่เดาว่าเป็นเพลงหรือเอฟเฟกต์
      if (p.detectSilence) {
        const occ = [...sp.map((s) => [s[0], s[1]] as const), ...silences.map((s) => [rs + s.start, rs + s.end] as const)].sort((a, b) => a[0] - b[0]);
        let cur = rs;
        for (const [a, b] of occ) { if (a - cur >= 1) ins.run(pid, Math.round(cur * 1000) / 1000, Math.round(a * 1000) / 1000, 'sound', null, '', 'detected'); cur = Math.max(cur, b); }
        if (rs + span - cur >= 1) ins.run(pid, Math.round(cur * 1000) / 1000, Math.round((rs + span) * 1000) / 1000, 'sound', null, '', 'detected');
      }
      db.prepare(`INSERT INTO audio_analysis (project_id, engine, model, provider_name, language, range_start, range_end, speech_count, partial, note, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET engine=excluded.engine, model=excluded.model, provider_name=excluded.provider_name, language=excluded.language,
        range_start=excluded.range_start, range_end=excluded.range_end, speech_count=excluded.speech_count, partial=excluded.partial, note=excluded.note, created_at=excluded.created_at`)
        .run(pid, p.engine, model, providerName, language, p.rangeStart, p.rangeEnd, sp.length, partial ? 1 : 0, note, repo.now());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { speechSegments: kept.length, droppedLowConfidence: dropped, silences: silences.length, language, model, partial, note };
  } finally { cs.stop(); fs.rmSync(wav, { force: true }); }
}
