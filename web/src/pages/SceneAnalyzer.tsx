import { useCallback, useEffect, useRef, useState } from 'react';
import { Combine, Scissors, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { api } from '../api';
import { useJobs } from '../hooks';
import type { Project, Scene } from '../types';
import ProjectShell from '../components/ProjectShell';
import { JobStatus } from '../components/JobStatus';
import { TimeField } from '../components/TimeField';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { SCENE_FIELDS, TRANSITIONS } from '../sceneFields';
import { AiRunDialog } from '../components/AiRunDialog';
import { BasisBadge } from '../components/Basis';
import { fmtTime } from '../utils';

export default function SceneAnalyzer() {
  return (
    <ProjectShell title="Scene Analyzer" subtitle="ตรวจจับการตัดต่อ แบ่งวิดีโอเป็น Scene และแก้ไขได้เอง">
      {(p) => <Scenes project={p} />}
    </ProjectShell>
  );
}

function Scenes({ project }: { project: Project }) {
  const pid = project.id;
  const v = project.video!;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opErr, setOpErr] = useState<string | null>(null);
  const [method, setMethod] = useState<'pyscenedetect' | 'ffmpeg'>('pyscenedetect');
  const [detector, setDetector] = useState<'content' | 'adaptive'>('content');
  const [threshold, setThreshold] = useState('');
  const [minLen, setMinLen] = useState('0.5');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [pyOk, setPyOk] = useState(true);
  const [aiFor, setAiFor] = useState<null | { ids?: string[] }>(null);

  const load = useCallback(async () => {
    try { setScenes(await api.scenes(pid)); setError(null); } catch (e: any) { setError(e.message); }
  }, [pid]);
  useEffect(() => { load(); api.health().then((h) => { const ok = h.tools.scenedetect?.ok ?? false; setPyOk(ok); if (!ok) setMethod('ffmpeg'); }).catch(() => {}); }, [load]);

  const { latest, active, refresh } = useJobs(pid, (j) => { if ((j.kind === 'detect_scenes' || j.kind === 'analyze_scenes') && j.status !== 'cancelled') load(); if (j.kind === 'analyze_scenes') load(); });
  const busyJob = active('detect_scenes');

  const defThr = method === 'ffmpeg' ? '0.3' : detector === 'adaptive' ? '3' : '27';
  async function detect(replace: boolean) {
    setConfirmReplace(false); setBusy(true); setOpErr(null);
    try {
      await api.detectScenes(pid, { method, detector: method === 'pyscenedetect' ? detector : undefined, threshold: Number(threshold || defThr), minSceneLen: Number(minLen), replace });
      refresh();
    } catch (e: any) {
      if (/ยืนยันการแทนที่/.test(e.message)) setConfirmReplace(true); else setOpErr(e.message);
    } finally { setBusy(false); }
  }
  const op = async (fn: () => Promise<Scene[]>) => { setOpErr(null); try { setScenes(await fn()); } catch (e: any) { setOpErr(e.message); await load(); } };
  const seek = (t: number) => { if (videoRef.current) { videoRef.current.currentTime = t; videoRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } };

  const hasManual = scenes?.some((s) => s.source === 'manual');
  const end = scenes?.length ? scenes[scenes.length - 1]!.end : v.duration;
  const begin = scenes?.length ? scenes[0]!.start : 0;
  const total = Math.max(0.001, end - begin);
  const field = 'min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm outline-none focus:border-accent';

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-line bg-black">
        <video ref={videoRef} controls playsInline preload="metadata" src={api.videoUrl(pid)} className="mx-auto max-h-[45vh] w-full" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} />
      </div>

      {scenes && scenes.length > 0 && (
        <div>
          <div className="flex h-9 overflow-hidden rounded-xl border border-line" role="list" aria-label="Timeline ของ Scene">
            {scenes.map((s, i) => (
              <button key={s.id} role="listitem" onClick={() => { seek(s.start); document.getElementById('scene-' + s.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}
                style={{ width: `${(s.duration / total) * 100}%` }} title={`Scene ${i + 1}: ${fmtTime(s.start, true)}–${fmtTime(s.end, true)}`}
                className={`min-w-[6px] border-r border-bg text-[10px] transition hover:brightness-125 ${i % 2 ? 'bg-electric/40' : 'bg-accent/40'}`}>{s.duration / total > 0.05 ? i + 1 : ''}</button>
            ))}
          </div>
          <div className="relative mt-1 h-1"><div className="absolute top-0 h-3 w-0.5 bg-white" style={{ left: `${Math.min(100, Math.max(0, ((now - begin) / total) * 100))}%` }} /></div>
        </div>
      )}

      <Card>
        <h2 className="mb-1 font-medium">ตรวจจับ Scene อัตโนมัติ</h2>
        <p className="mb-4 text-xs text-muted">ใช้ช่วงวิเคราะห์ที่บันทึกไว้ในหน้า Video Analyzer ({fmtTime(project.analysisStart ?? 0)}–{fmtTime(project.analysisEnd ?? v.duration)}) · ตรวจจับได้เฉพาะ “การตัดภาพ” ส่วน fade/dissolve ที่ค่อยเป็นค่อยไปอาจพลาด ให้แก้เองได้</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-muted">วิธีตรวจจับ
            <select className={field + ' mt-1'} value={method} onChange={(e) => { setMethod(e.target.value as any); setThreshold(''); }}>
              <option value="pyscenedetect" disabled={!pyOk}>PySceneDetect{pyOk ? '' : ' (ไม่พบบนเซิร์ฟเวอร์)'}</option>
              <option value="ffmpeg">FFmpeg scene score</option>
            </select>
          </label>
          {method === 'pyscenedetect' && (
            <label className="text-xs text-muted">ตัวตรวจจับ
              <select className={field + ' mt-1'} value={detector} onChange={(e) => { setDetector(e.target.value as any); setThreshold(''); }}>
                <option value="content">Content (ทั่วไป)</option><option value="adaptive">Adaptive (กล้องเคลื่อนไหวเยอะ)</option>
              </select>
            </label>
          )}
          <label className="text-xs text-muted">Threshold (ค่าเริ่มต้น {defThr})
            <input className={field + ' mt-1'} type="number" step="any" placeholder={defThr} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </label>
          <label className="text-xs text-muted">ความยาว Scene ขั้นต่ำ (วินาที)
            <input className={field + ' mt-1'} type="number" min={0.1} step={0.1} value={minLen} onChange={(e) => setMinLen(e.target.value)} />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => detect(false)} loading={busy} disabled={!!busyJob}><Wand2 className="size-4" />ตรวจจับ Scene</Button>
          {hasManual && <Badge tone="warn">มี Scene ที่แก้เอง</Badge>}
        </div>
        {opErr && <p role="alert" className="mt-3 text-sm text-red-300">{opErr}</p>}
        <div className="mt-4"><JobStatus job={latest('detect_scenes')} title="ตรวจจับ Scene" onChanged={refresh} /></div>
      </Card>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-medium">Scene {scenes && scenes.length > 0 && <span className="text-sm font-normal text-muted">({scenes.length})</span>}</h2>
          {scenes && scenes.length > 0 && <Button onClick={() => setAiFor({})} disabled={!!active('analyze_scenes')}><Sparkles className="size-4" />วิเคราะห์ Scene ทั้งหมดด้วย AI</Button>}
          {scenes && scenes.length > 0 && <Button onClick={() => op(() => api.splitScene(pid, now))}><Scissors className="size-4" />แบ่ง Scene ที่ {fmtTime(now, true)}</Button>}
        </div>
        <div className="mb-3"><JobStatus job={latest('analyze_scenes')} title="วิเคราะห์ Scene ด้วย AI" onChanged={refresh} /></div>
        {!scenes ? (error ? <ErrorState message={error} onRetry={load} /> : <div className="space-y-3"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>)
        : scenes.length === 0 ? (
          <EmptyState icon={Scissors} title="ยังไม่มี Scene" text="ตรวจจับอัตโนมัติด้านบน หรือเริ่มด้วย Scene เดียวครอบทั้งช่วงแล้วแบ่งเองตามตำแหน่งที่เล่น"
            action={<Button onClick={() => op(() => api.initScene(pid))}>สร้าง Scene เริ่มต้น</Button>} />
        ) : (
          <ul className="space-y-4">
            {scenes.map((s, i) => (
              <SceneCard key={s.id} pid={pid} scene={s} prev={scenes[i - 1]} next={scenes[i + 1]} maxT={v.duration}
                onSeek={() => seek(s.start)} onPatch={(b) => op(() => api.patchScene(pid, s.id, b))}
                onAnalyze={() => setAiFor({ ids: [s.id] })} analyzing={!!active('analyze_scenes')} onMerge={() => op(() => api.mergeScene(pid, s.id))} onDelete={() => op(() => api.deleteScene(pid, s.id))} />
            ))}
          </ul>
        )}
      </section>

      <AiRunDialog open={aiFor !== null} onClose={() => setAiFor(null)} projectId={pid} kind="scenes" title="วิเคราะห์ Scene ด้วย AI"
        selection={aiFor?.ids ? { sceneIds: aiFor.ids } : {}} onStarted={() => refresh()} />
      <ConfirmDialog open={confirmReplace} danger title="เขียนทับ Scene ที่แก้ไขเอง?" text="มี Scene ที่คุณแก้ไขหรือแบ่งเองอยู่ การตรวจจับใหม่จะลบ Scene และรายละเอียดทั้งหมดที่บันทึกไว้" confirmLabel="ตรวจจับใหม่และแทนที่" onConfirm={() => detect(true)} onCancel={() => setConfirmReplace(false)} />
    </div>
  );
}

function SceneCard({ pid, scene: s, prev, next, maxT, onSeek, onPatch, onMerge, onDelete, onAnalyze, analyzing }: {
  pid: string; scene: Scene; prev?: Scene; next?: Scene; maxT: number; onAnalyze: () => void; analyzing: boolean;
  onSeek: () => void; onPatch: (b: object) => void; onMerge: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const ai = s.data.ai as Record<string, any> | undefined;
  return (
    <li id={'scene-' + s.id} className="rounded-2xl border border-line bg-panel p-3 sm:p-4">
      <div className="flex gap-3">
        <button onClick={onSeek} className="shrink-0" aria-label={`ไปที่ Scene ${s.idx + 1} ในวิดีโอ`}>
          <img src={api.sceneThumb(pid, s.id, `?v=${encodeURIComponent(s.updatedAt)}`)} alt="" loading="lazy" className="h-20 w-32 rounded-lg bg-panel2 object-cover sm:h-24 sm:w-40" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">Scene {s.idx + 1}</span>
            <Badge tone={s.source === 'auto' ? 'neutral' : 'warn'}>{s.source === 'auto' ? 'ตรวจจับอัตโนมัติ' : 'แก้ไขเอง'}</Badge>
            <Badge>{fmtTime(s.duration, true)}</Badge>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <TimeField label={`Scene ${s.idx + 1} เริ่ม`} value={s.start} max={maxT} onCommit={(t) => onPatch({ start: t })} className={!prev ? 'opacity-50 pointer-events-none' : ''} />
            <TimeField label={`Scene ${s.idx + 1} สิ้นสุด`} value={s.end} max={maxT} onCommit={(t) => onPatch({ end: t })} className={!next ? 'opacity-50 pointer-events-none' : ''} />
          </div>
          <label className="mt-2 block text-xs text-muted">Transition (เข้าสู่ Scene นี้)
            <select value={s.transition} onChange={(e) => onPatch({ transition: e.target.value })} className="ml-2 min-h-9 rounded-lg border border-line bg-panel2 px-2 text-sm text-white">
              {[...new Set([...TRANSITIONS, s.transition])].map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'ซ่อนรายละเอียด' : 'รายละเอียด Scene'}</Button>
        <Button onClick={onAnalyze} disabled={analyzing}><Sparkles className="size-4" />{ai ? 'วิเคราะห์ซ้ำด้วย AI' : 'วิเคราะห์ด้วย AI'}</Button>
        <Button onClick={onMerge} disabled={!next}><Combine className="size-4" />รวมกับ Scene ถัดไป</Button>
        <Button variant="danger" onClick={() => setConfirmDel(true)}><Trash2 className="size-4" />ลบ</Button>
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          {ai && <p className="text-xs text-muted">วิเคราะห์โดย {ai.provider} · {ai.model} จากภาพ {Array.isArray(ai.sampleTimes) ? ai.sampleTimes.length : '?'} ภาพ (วินาทีที่ {Array.isArray(ai.sampleTimes) ? ai.sampleTimes.map((t: number) => t.toFixed(1)).join(', ') : '-'}) — ผลจาก AI ไม่ใช่ข้อเท็จจริงที่ยืนยันแล้ว แก้ไขได้ทั้งหมด</p>}
          {SCENE_FIELDS.map((f) => {
            const af = ai?.fields?.[f.key] as { text: string; basis: any } | undefined;
            const val = String(s.data[f.key] ?? '');
            return <DataField key={f.key} label={f.label} value={val} badge={af ? <BasisBadge basis={af.basis} edited={val !== af.text} /> : undefined} onCommit={(v) => onPatch({ data: { [f.key]: v } })} />;
          })}
          <div className="rounded-xl bg-panel2/60 p-3 text-xs text-muted">
            <div>ก่อนหน้า: {prev ? String(prev.data.description ?? '') || `Scene ${prev.idx + 1} (ยังไม่มีคำอธิบาย)` : '—'}</div>
            <div className="mt-1">ถัดไป: {next ? String(next.data.description ?? '') || `Scene ${next.idx + 1} (ยังไม่มีคำอธิบาย)` : '—'}</div>
          </div>
        </div>
      )}
      <ConfirmDialog open={confirmDel} danger title={`ลบ Scene ${s.idx + 1}?`} text="ช่วงเวลาของ Scene นี้จะถูกรวมเข้ากับ Scene ข้างเคียง และรายละเอียดที่บันทึกไว้จะหายไป" confirmLabel="ลบ" onConfirm={() => { setConfirmDel(false); onDelete(); }} onCancel={() => setConfirmDel(false)} />
    </li>
  );
}

function DataField({ label, value, badge, onCommit }: { label: string; value: string; badge?: React.ReactNode; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="block text-xs text-muted"><span className="mr-2">{label}</span>{badge}
      <textarea value={text} rows={2} maxLength={4000} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onCommit(text)}
        className="mt-1 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" />
    </label>
  );
}
