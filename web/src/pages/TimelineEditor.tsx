import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Scissors, Trash2, ZoomIn, ZoomOut, Merge, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { Project, Segment, TimelineData, TimelineEntity, TimelineScene } from '../types';
import ProjectShell from '../components/ProjectShell';
import { Badge, Button, Card, ConfirmDialog, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

export default function TimelineEditor() {
  return (
    <ProjectShell title="Timeline Editor" subtitle="ดูและแก้ไข Scene, เสียง, ตัวละคร และ Prompt บนแกนเวลาเดียวกัน — การแก้ไขบันทึกลงข้อมูลจริงและอัปเดตส่วนที่เกี่ยวข้อง">
      {(p) => <Editor project={p} />}
    </ProjectShell>
  );
}

const KIND_CLS: Record<string, string> = { speech: 'bg-sky-500/60', music: 'bg-fuchsia-500/60', sfx: 'bg-orange-500/60', ambient: 'bg-teal-500/60', silence: 'bg-zinc-600/60', sound: 'bg-amber-600/60' };
const KIND_TH: Record<string, string> = { speech: 'เสียงพูด', music: 'ดนตรี', sfx: 'เอฟเฟกต์', ambient: 'บรรยากาศ', silence: 'เงียบ', sound: 'เสียงไม่จัดประเภท' };
type Sel = { t: 'scene'; id: string } | { t: 'seg'; id: number } | null;

function Editor({ project }: { project: Project }) {
  const pid = project.id; const dur = project.video!.duration;
  const [sp, setSp] = useSearchParams(); const platform = sp.get('platform') ?? 'generic';
  const [tl, setTl] = useState<TimelineData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pps, setPps] = useState(() => Math.max(6, Math.min(120, 320 / Math.max(1, dur))));
  const [t, setT] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const load = useCallback(async () => { try { setTl(await api.timeline(pid, platform)); setError(null); } catch (e: any) { setError(e.message); } }, [pid, platform]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, ok?: string) => { setErr(null); setMsg(null); try { await fn(); await load(); if (ok) setMsg(ok); return true; } catch (e: any) { setErr(e.message); return false; } };
  const seek = (x: number) => { const v = Math.max(0, Math.min(dur, x)); setT(v); if (vid.current) vid.current.currentTime = v; };
  const ticks = useMemo(() => { const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]; const s = steps.find((x) => x * pps >= 56) ?? 600; return Array.from({ length: Math.floor(dur / s) + 1 }, (_, i) => i * s); }, [pps, dur]);

  if (!tl) return error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />;
  const W = Math.max(1, dur * pps);
  const scene = sel?.t === 'scene' ? tl.scenes.find((s) => s.id === sel.id) ?? null : null;
  const seg = sel?.t === 'seg' ? tl.transcript.find((s) => s.id === sel.id) ?? null : null;
  const curScene = tl.scenes.find((s) => t >= s.start && t < s.end) ?? tl.scenes[tl.scenes.length - 1];
  const pos = (a: number) => ({ left: a * pps });
  const box = (a: number, b: number) => ({ left: a * pps, width: Math.max(2, (b - a) * pps) });

  const Row = ({ label, children, h = 'h-10', testid }: { label: string; children: React.ReactNode; h?: string; testid?: string }) => (
    <div className="mb-2"><div className="sticky left-0 mb-0.5 w-fit text-[11px] text-muted">{label}</div>
      <div data-testid={testid} className={`relative ${h} rounded-lg bg-panel2/60`} style={{ width: W }} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / pps); }}>{children}</div></div>
  );
  const entityRows = (list: TimelineEntity[], kind: string) => list.map((c) => (
    <Row key={c.id} label={`${c.ref} ${c.name}${c.hasReference ? ' · มีภาพอ้างอิง' : ''}`} h="h-8" testid={`${kind}-${c.ref}`}>
      {c.spans.map((s, i) => <div key={i} className="absolute top-1 h-6 rounded bg-violet-500/60" style={box(s.start, s.end)} title={`${c.ref} ${fmtTime(s.start)}–${fmtTime(s.end)}`} />)}
    </Row>));

  return (
    <div className="space-y-4">
      <Card>
        <video ref={vid} src={api.videoUrl(pid)} controls playsInline preload="metadata" className="aspect-video w-full max-w-xl rounded-xl bg-black" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge tone="accent">{fmtTime(t)} / {fmtTime(dur)}</Badge>{curScene && <Badge>Scene {curScene.idx + 1}</Badge>}
          <Button aria-label="ซูมออก" onClick={() => setPps((p) => Math.max(2, p / 1.5))}><ZoomOut className="size-4" /></Button>
          <Button aria-label="ซูมเข้า" onClick={() => setPps((p) => Math.min(300, p * 1.5))}><ZoomIn className="size-4" /></Button>
          <Button onClick={() => act(() => api.splitScene(pid, Number(t.toFixed(2))), `แบ่ง Scene ที่ ${fmtTime(t)} แล้ว`)}><Scissors className="size-4" />แบ่ง Scene ที่ตำแหน่งนี้</Button>
          <select aria-label="แพลตฟอร์ม Prompt" className="min-h-11 rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={platform} onChange={(e) => setSp({ platform: e.target.value })}>
            {(['generic', 'veo', 'kling', 'runway']).map((p) => <option key={p} value={p}>Prompt: {p}</option>)}</select>
        </div>
        {msg && <p role="status" className="mt-2 text-sm text-emerald-300">{msg}</p>}
        {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
      </Card>

      <Card>
        <div data-testid="timeline" className="overflow-x-auto pb-2">
          <div className="relative" style={{ width: W }}>
            <div className="relative mb-1 h-5 border-b border-line text-[10px] text-muted" style={{ width: W }}>{ticks.map((x) => <span key={x} className="absolute top-0 border-l border-line pl-1" style={pos(x)}>{fmtTime(x)}</span>)}</div>
            <div data-testid="playhead" className="pointer-events-none absolute top-0 z-10 h-full w-px bg-red-400" style={pos(t)} />
            <Row label={`วิดีโอ · ${tl.frames.total} เฟรมที่แยกไว้${tl.frames.analyzed ? ` (วิเคราะห์ด้วย AI ${tl.frames.analyzed})` : ''}${tl.frames.downsampled ? ' · แสดงบางส่วน' : ''}`} h="h-6">
              {tl.frames.times.map((x, i) => <div key={i} className="absolute top-1 h-4 w-px bg-sky-300/60" style={pos(x)} />)}</Row>
            <Row label="Scene" testid="track-scenes">
              {tl.scenes.map((s) => (
                <button key={s.id} data-testid="tl-scene" onClick={(e) => { e.stopPropagation(); setSel({ t: 'scene', id: s.id }); seek(s.start); }}
                  className={`absolute top-0 h-full overflow-hidden rounded-lg border px-1 text-left text-xs ${sel?.t === 'scene' && sel.id === s.id ? 'border-white bg-accent/70' : 'border-line bg-accent/30'}`} style={box(s.start, s.end)}>S{s.idx + 1}</button>))}</Row>
            {tl.characters.length > 0 && entityRows(tl.characters, 'char')}
            {tl.objects.length > 0 && entityRows(tl.objects, 'obj')}
            <Row label={tl.hasAudio ? `เสียง / Transcript (${tl.transcript.length} ช่วง)` : 'เสียง (วิดีโอไม่มีเสียง)'} testid="track-audio">
              {tl.transcript.map((s) => (
                <button key={s.id} data-testid="tl-seg" onClick={(e) => { e.stopPropagation(); setSel({ t: 'seg', id: s.id }); seek(s.start); }} title={`${KIND_TH[s.kind]} ${s.text}`}
                  className={`absolute top-0 h-full overflow-hidden rounded border px-1 text-left text-[11px] ${KIND_CLS[s.kind]} ${sel?.t === 'seg' && sel.id === s.id ? 'border-white' : 'border-transparent'}`} style={box(s.start, s.end)}>{s.text || KIND_TH[s.kind]}</button>))}</Row>
            <Row label={`Prompt (${platform})`} testid="track-prompts">
              {tl.scenes.map((s) => (
                <button key={s.id} data-testid="tl-prompt" onClick={(e) => { e.stopPropagation(); setSel({ t: 'scene', id: s.id }); seek(s.start); }}
                  className={`absolute top-0 h-full overflow-hidden rounded-lg border px-1 text-left text-[11px] ${!s.prompt ? 'border-dashed border-line text-muted' : s.prompt.stale ? 'border-amber-400 bg-amber-500/25' : s.prompt.edited ? 'border-sky-400 bg-sky-500/25' : 'border-emerald-500/50 bg-emerald-500/20'}`} style={box(s.start, s.end)}>
                  {!s.prompt ? 'ไม่มี Prompt' : s.prompt.stale ? 'เวลาเปลี่ยน — ควรสร้างใหม่' : s.prompt.edited ? 'แก้เอง' : 'พร้อม'}</button>))}</Row>
          </div>
        </div>
        <p className="mt-1 text-xs text-muted">แตะแถบเพื่อเลือก/เลื่อนตำแหน่งเล่น · เลื่อนซ้าย-ขวาเพื่อดูส่วนอื่น · สีเหลืองในแถว Prompt = เวลาของ Scene เปลี่ยนหลังสร้าง Prompt</p>
      </Card>

      {scene && <ScenePanel key={scene.id + scene.start + scene.end} pid={pid} s={scene} last={scene.idx === tl.scenes.length - 1} t={t} platform={platform} act={act} onGone={() => setSel(null)} />}
      {seg && <SegPanel key={seg.id} pid={pid} s={seg} dur={dur} act={act} onGone={() => setSel(null)} />}
      {!sel && <p className="text-sm text-muted">เลือก Scene หรือช่วงเสียงบนแกนเวลาเพื่อแก้ไข</p>}
    </div>
  );
}

const inp = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white';
function ScenePanel({ pid, s, last, t, platform, act, onGone }: { pid: string; s: TimelineScene; last: boolean; t: number; platform: string; act: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>; onGone: () => void }) {
  const [start, setStart] = useState(s.start.toFixed(2)); const [end, setEnd] = useState(s.end.toFixed(2));
  const [prompt, setPrompt] = useState(s.prompt?.text ?? ''); const [del, setDel] = useState(false);
  const first = s.idx === 0;
  return (
    <Card>
      <div data-testid="scene-panel" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2"><Badge tone="accent">Scene {s.idx + 1}</Badge><span className="text-sm text-muted">{fmtTime(s.start)}–{fmtTime(s.end)} · {(s.end - s.start).toFixed(2)}s</span></div>
        {s.description && <p className="text-sm text-muted">{s.description}</p>}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-muted">เริ่ม (วินาที){first && ' — Scene แรกแก้ไม่ได้'}<input aria-label="เวลาเริ่ม" inputMode="decimal" disabled={first} className={inp} value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="text-xs text-muted">จบ (วินาที){last && ' — Scene สุดท้ายแก้ไม่ได้'}<input aria-label="เวลาจบ" inputMode="decimal" disabled={last} className={inp} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => { if (!first) setStart(t.toFixed(2)); if (first && !last) setEnd(t.toFixed(2)); }}>ใช้ตำแหน่งเล่นปัจจุบัน</Button>
          <Button variant="primary" onClick={() => {
            const patch: Record<string, number> = {}; const a = Number(start), b = Number(end);
            if (!first && Math.abs(a - s.start) > 1e-6) patch.start = a; if (!last && Math.abs(b - s.end) > 1e-6) patch.end = b;
            if (!Object.keys(patch).length) return;
            act(() => api.patchScene(pid, s.id, patch), 'ปรับเวลา Scene แล้ว (Scene ข้างเคียงขยับตามอัตโนมัติ)');
          }}>บันทึกเวลา</Button>
          {!last && <Button onClick={() => act(() => api.mergeScene(pid, s.id), 'รวมกับ Scene ถัดไปแล้ว')}><Merge className="size-4" />รวมกับ Scene ถัดไป</Button>}
          <Button variant="danger" onClick={() => setDel(true)}><Trash2 className="size-4" />ลบ Scene</Button>
        </div>
        <div>
          <label className="text-xs text-muted">Prompt ({platform})
            {s.prompt ? <textarea aria-label="Prompt ของ Scene" rows={5} className={inp + ' py-2'} value={prompt} maxLength={12000} onChange={(e) => setPrompt(e.target.value)} onBlur={() => prompt !== s.prompt!.text && act(() => api.patchPrompt(pid, s.id, platform, { prompt }), 'บันทึก Prompt แล้ว')} />
              : <p className="mt-1 text-sm text-muted">ยังไม่มี Prompt — <Link className="text-accent underline" to={`/projects/${pid}/prompts?platform=${platform}`}>สร้างที่ Prompt Generator</Link></p>}</label>
          {s.prompt?.stale && <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">เวลาของ Scene เปลี่ยนหลังสร้าง Prompt นี้ (ความยาว/คำแนะนำช็อตอาจไม่ตรง)
            <div className="mt-2"><Button onClick={() => act(() => api.rerenderPrompt(pid, s.id, platform), 'สร้าง Prompt ใหม่จากองค์ประกอบแล้ว')}><RefreshCw className="size-4" />สร้างข้อความใหม่จากองค์ประกอบ</Button></div></div>}
          {s.prompt?.pendingImprovement && <p className="mt-2 text-sm text-amber-200">มีข้อเสนอปรับปรุง Prompt รอตัดสินใจ — <Link className="underline" to={`/projects/${pid}/improver?scene=${s.id}&platform=${platform}`}>ดู</Link></p>}
        </div>
      </div>
      <ConfirmDialog open={del} danger title={`ลบ Scene ${s.idx + 1}?`} text="Scene ข้างเคียงจะขยายมาครอบช่วงเวลานี้ Prompt และการปรากฏของตัวละคร/วัตถุใน Scene นี้จะถูกลบ" confirmLabel="ลบ"
        onConfirm={async () => { setDel(false); if (await act(() => api.deleteScene(pid, s.id), `ลบ Scene ${s.idx + 1} แล้ว`)) onGone(); }} onCancel={() => setDel(false)} />
    </Card>
  );
}

function SegPanel({ pid, s, dur, act, onGone }: { pid: string; s: Segment; dur: number; act: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>; onGone: () => void }) {
  const [text, setText] = useState(s.text); const [a, setA] = useState(s.start.toFixed(2)); const [b, setB] = useState(s.end.toFixed(2)); const [kind, setKind] = useState(s.kind); const [del, setDel] = useState(false);
  return (
    <Card>
      <div data-testid="seg-panel" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2"><Badge tone="accent">{KIND_TH[s.kind]}</Badge><span className="text-xs text-muted">{s.source === 'manual' ? 'เพิ่มเอง' : s.edited ? 'แก้ไขแล้ว' : 'อัตโนมัติ'} · 0–{fmtTime(dur)}</span></div>
        <label className="text-xs text-muted">ข้อความ<textarea aria-label="ข้อความของช่วงเสียง" rows={3} className={inp + ' py-2'} value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} /></label>
        <div className="grid grid-cols-3 gap-3">
          <label className="text-xs text-muted">เริ่ม<input aria-label="เริ่มช่วงเสียง" inputMode="decimal" className={inp} value={a} onChange={(e) => setA(e.target.value)} /></label>
          <label className="text-xs text-muted">จบ<input aria-label="จบช่วงเสียง" inputMode="decimal" className={inp} value={b} onChange={(e) => setB(e.target.value)} /></label>
          <label className="text-xs text-muted">ชนิด<select aria-label="ชนิดช่วงเสียง" className={inp} value={kind} onChange={(e) => setKind(e.target.value as Segment['kind'])}>{Object.entries(KIND_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <div className="flex gap-2"><Button variant="primary" onClick={() => act(() => api.patchSegment(pid, s.id, { text, start: Number(a), end: Number(b), kind }), 'บันทึกช่วงเสียงแล้ว')}>บันทึก</Button>
          <Button variant="danger" onClick={() => setDel(true)}><Trash2 className="size-4" />ลบ</Button></div>
        <p className="text-xs text-muted">หลังแก้ Transcript ไปที่ Audio Analyzer แล้วกด “นำไปใส่ Scene” เพื่ออัปเดตบทสนทนาของ Scene</p>
      </div>
      <ConfirmDialog open={del} danger title="ลบช่วงเสียงนี้?" text="ลบเฉพาะช่วงเสียงนี้ออกจาก Transcript" confirmLabel="ลบ" onConfirm={async () => { setDel(false); if (await act(() => api.deleteSegment(pid, s.id), 'ลบแล้ว')) onGone(); }} onCancel={() => setDel(false)} />
    </Card>
  );
}
