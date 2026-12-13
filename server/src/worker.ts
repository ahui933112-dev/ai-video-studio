// Worker: process แยกจาก Web API สำหรับงานหนัก (ffmpeg / python / เรียก AI)
import { ensureDirs } from './config.js';
ensureDirs();
const { migrate } = await import('./db.js');
migrate();
const queue = await import('./jobs/queue.js');
const repo = await import('./repo.js');
const { CancelledError } = await import('./ffmpeg.js');
const { handlers } = await import('./jobs/registry.js');
const { runAs } = await import('./context.js');
const { db } = await import('./db.js');

queue.failOrphans();
console.log('[worker] started, kinds:', Object.keys(handlers).join(', '));
let stop = false;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stop = true; setTimeout(() => process.exit(0), 300); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
while (!stop) {
  let job;
  try { job = queue.claimNext(); } catch (e: any) { console.error('[worker] claim failed', e?.message); await sleep(1500); continue; }
  if (!job) { await sleep(700); continue; }
  // งานรันในบริบทของเจ้าของโปรเจกต์ (ข้อมูล/API key ของผู้ใช้คนอื่นเข้าถึงไม่ได้)
  const owner = (db.prepare('SELECT user_id FROM projects WHERE id = ?').get(job.project_id) as any)?.user_id as string | undefined;
  if (!owner) { queue.finish(job.id, 'error', { error: 'โปรเจกต์ถูกลบแล้ว' }); continue; }
  await runAs(owner, () => runJob(job));
}

async function runJob(job: NonNullable<ReturnType<typeof queue.claimNext>>) {
  const proj = repo.getProjectRow(job.project_id);
  const name = proj?.name ?? '';
  // Watchdog: งานที่ทำเกินเพดานเวลาจะถูกสั่งหยุดและบันทึกเป็นข้อผิดพลาดที่ชัดเจน
  const limitMs = (job.time_limit_sec ?? 0) * 1000;
  const wd = limitMs > 0 ? setTimeout(() => { console.error('[worker] time limit exceeded', job.kind, job.id); queue.markTimedOut(job.id); }, limitMs) : null;
  try {
    const h = handlers[job.kind];
    if (!h) throw new Error(`ไม่รู้จักงานประเภท ${job.kind}`);
    const result = await h(job);
    queue.finish(job.id, 'done', { result });
    repo.logEvent(job.project_id, name, job.kind, 'success', `${job.kind} เสร็จสิ้น`);
  } catch (e: any) {
    if (queue.wasTimedOut(job.id)) {
      const hrs = (job.time_limit_sec ?? 0) / 3600;
      const msg = `งานใช้เวลาเกินเพดานที่กำหนด (${hrs >= 1 ? +hrs.toFixed(1) + ' ชั่วโมง' : (job.time_limit_sec ?? 0) >= 60 ? Math.round((job.time_limit_sec ?? 0) / 60) + ' นาที' : (job.time_limit_sec ?? 0) + ' วินาที'}, ระดับ ${job.limit_tier}) จึงถูกหยุด — ผลที่ทำเสร็จก่อนหน้าถูกเก็บไว้ ลองแบ่งช่วงวิเคราะห์ให้สั้นลง`;
      queue.finish(job.id, 'error', { error: msg });
      repo.logEvent(job.project_id, name, job.kind, 'error', `${job.kind} เกินเวลา`);
    } else if (e instanceof CancelledError) {
      queue.finish(job.id, 'cancelled');
      repo.logEvent(job.project_id, name, job.kind, 'error', `${job.kind} ถูกยกเลิก`);
    } else {
      console.error('[worker] job failed', job.kind, e?.message);
      queue.finish(job.id, 'error', { error: String(e?.message ?? e).slice(0, 500) });
      repo.logEvent(job.project_id, name, job.kind, 'error', `${job.kind} ล้มเหลว: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  } finally { if (wd) clearTimeout(wd); }
}
