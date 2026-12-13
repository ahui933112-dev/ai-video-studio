import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitCompare, Info, Pause, Play, Trash2, UploadCloud, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, uploadRecreation } from '../api';
import type { CheckFull, CheckScene, Dim, Project, RecreationsData } from '../types';
import ProjectShell from '../components/ProjectShell';
import { JobStatus } from '../components/JobStatus';
import { useJobs } from '../hooks';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, ProgressBar, Skeleton } from '../components/ui';
import { fmtBytes, fmtTime } from '../utils';

const DIM_TH: Record<Dim, string> = { visual: 'ภาพ/การจัดวาง', color: 'สี', lighting: 'แสง', motion: 'การเคลื่อนไหว', camera: 'เคลื่อนกล้อง (ประมาณ)', audio: 'รูปทรงความดังเสียง' };
const DIMS = Object.keys(DIM_TH) as Dim[];

export default function RecreationChecker() {
  return (
    <ProjectShell title="Recreation Quality Checker" subtitle="เทียบวิดีโอที่สร้างใหม่กับต้นฉบับรายฉาก ด้วยตัวชี้วัดทางสถิติของภาพ (ไม่ใช่การประเมินแบบมนุษย์)">
      {(p) => <Checker project={p} />}
    </ProjectShell>
  );
}

function Checker({ project }: { project: Project }) {
  const pid = project.id;
  const [data, setData] = useState<RecreationsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recId, setRecId] = useState('');
  const [checkId, setCheckId] = useState('');
  const [check, setCheck] = useState<CheckFull | null>(null);
  const [samples, setSamples] = useState(5);
  const [offset, setOffset] = useState('0');
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [up, setUp] = useState<{ name: string; loaded: number; total: number } | null>(null);
  const [delRec, setDelRec] = useState<string | null>(null);
  const load = useCallback(async () => { try { const d = await api.recreations(pid); setData(d); setError(null); return d; } catch (e: any) { setError(e.message); return null; } }, [pid]);
  const { latest, active, refresh } = useJobs(pid, (j) => { if (j.kind === 'compare_recreation') { load().then((d) => { if (j.status === 'done' && j.result?.checkId) setCheckId(j.result.checkId); else if (d?.checks[0]) setCheckId((c) => c || d.checks[0]!.id); }); } });
  useEffect(() => { load().then((d) => { if (!d) return; setRecId((r) => r || d.recreations[0]?.id || ''); setCheckId((c) => c || d.checks[0]?.id || ''); }); }, [load]);
  useEffect(() => { if (!checkId) { setCheck(null); return; } let live = true; api.check(pid, checkId).then((c) => live && setCheck(c)).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [pid, checkId]);
  const rec = data?.recreations.find((r) => r.id === recId) ?? null;
  const busy = !!active('compare_recreation');

  function pick(f: File | undefined) {
    if (!f) return; setErr(null);
    setUp({ name: f.name, loaded: 0, total: f.size });
    uploadRecreation(pid, f, (loaded, total) => setUp({ name: f.name, loaded, total })).promise
      .then(async (r) => { setUp(null); const d = await load(); if (d) setRecId(r.id); })
      .catch((e) => { setUp(null); setErr(e.message); });
  }
  async function run() {
    if (!rec) return;
    const off = Number(offset);
    if (!Number.isFinite(off) || off < -60 || off > 60) return setErr('ค่าเลื่อนเวลาต้องอยู่ระหว่าง −60 ถึง 60 วินาที');
    setStarting(true); setErr(null);
    try { await api.runCheck(pid, { recreationId: rec.id, samples, offset: off }); refresh(); } catch (e: any) { setErr(e.message); } finally { setStarting(false); }
  }

  if (!data) return error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />;
  const result = check?.result;

  return (
    <div className="space-y-5">
      <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
        คะแนนที่แสดงเป็น <b>ตัวเลขทางสถิติของภาพ</b> (OpenCV) ไม่ใช่การประเมินความเหมือนแบบมนุษย์ และไม่ได้ประเมินลักษณะ/ตำแหน่งตัวละคร มุมกล้อง หรือความหมายของเนื้อหา
      </p>
      <details className="rounded-2xl border border-line bg-panel">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-3 text-sm font-medium"><Info className="size-4" />วิธีคำนวณคะแนนและข้อจำกัด</summary>
        <div className="space-y-3 px-4 pb-4 text-sm">
          <p className="text-muted">{data.methodology.summary}</p>
          <div><div className="mb-1 font-medium">วิธีคำนวณ</div><ul className="list-disc space-y-1 pl-5 text-muted">{data.methodology.steps.map((s) => <li key={s}>{s}</li>)}</ul></div>
          <div><div className="mb-1 font-medium text-amber-200">ข้อจำกัด</div><ul className="list-disc space-y-1 pl-5 text-muted">{data.methodology.limitations.map((s) => <li key={s}>{s}</li>)}</ul></div>
        </div>
      </details>

      <Card>
        <h2 className="mb-2 font-semibold">1. วิดีโอที่สร้างใหม่</h2>
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 py-3 text-sm hover:border-accent">
          <UploadCloud className="size-4" />เลือกไฟล์วิดีโอที่สร้างใหม่ (MP4 / MOV / WEBM) — ได้สูงสุด {data.max} ไฟล์
          <input type="file" aria-label="อัปโหลดวิดีโอที่สร้างใหม่" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm" className="sr-only" disabled={!!up || data.recreations.length >= data.max} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {up && <div className="mt-3" aria-live="polite"><div className="mb-1 truncate text-xs text-muted">{up.name} · {fmtBytes(up.loaded)} / {fmtBytes(up.total)}</div><ProgressBar value={(up.loaded / up.total) * 100} /></div>}
        {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
        {!data.recreations.length ? <p className="mt-3 text-sm text-muted">ยังไม่มีวิดีโอที่สร้างใหม่ — อัปโหลดเพื่อเริ่มเปรียบเทียบ</p> : (
          <ul className="mt-3 space-y-2">{data.recreations.map((r) => (
            <li key={r.id} data-testid="recreation" className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${r.id === recId ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <button className="min-h-11 min-w-0 flex-1 text-left" onClick={() => setRecId(r.id)} aria-pressed={r.id === recId}>
                <div className="truncate text-sm font-medium">{r.originalName}</div>
                <div className="text-xs text-muted">{fmtTime(r.duration)} · {r.width}×{r.height} · {r.hasAudio ? 'มีเสียง' : 'ไม่มีเสียง'} · {fmtBytes(r.sizeBytes)}</div>
              </button>
              <Button variant="ghost" aria-label={`ลบ ${r.originalName}`} onClick={() => setDelRec(r.id)}><Trash2 className="size-4" /></Button>
            </li>))}</ul>)}
      </Card>

      {rec && <SideBySide pid={pid} recId={rec.id} />}

      {rec && (
        <Card>
          <h2 className="mb-2 font-semibold">2. เทียบกับต้นฉบับ</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted">จำนวนเฟรมที่สุ่มต่อฉาก
              <select aria-label="จำนวนเฟรมที่สุ่ม" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={samples} onChange={(e) => setSamples(Number(e.target.value))}>
                {[3, 5, 7, 9].map((n) => <option key={n} value={n}>{n} เฟรม</option>)}</select></label>
            <label className="text-xs text-muted sm:col-span-2">เลื่อนเวลาวิดีโอใหม่ (วินาที, + = วิดีโอใหม่เริ่มช้ากว่า)
              <input aria-label="ค่าเลื่อนเวลา" inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={offset} onChange={(e) => setOffset(e.target.value)} /></label>
          </div>
          <p className="mt-2 text-xs text-muted">ระบบจับคู่ฉากตามสัดส่วนความยาวรวม ({fmtTime(project.video!.duration)} ↔ {fmtTime(rec.duration)}) — ถ้าจังหวะไม่ตรงกัน ให้ปรับค่าเลื่อนเวลา การเทียบไม่ใช้ AI จึงไม่มีค่าใช้จ่ายและไม่เรียก API ใด ๆ</p>
          <div className="mt-3"><Button variant="primary" onClick={run} loading={starting} disabled={busy}><GitCompare className="size-4" />เริ่มเทียบ</Button></div>
          <div className="mt-3"><JobStatus job={latest('compare_recreation')} title="เทียบวิดีโอที่สร้างใหม่" onChanged={refresh} /></div>
        </Card>
      )}

      {data.checks.length > 0 && (
        <Card>
          <h2 className="mb-2 font-semibold">3. ผลการเทียบ</h2>
          <label className="text-xs text-muted">ครั้งที่เทียบ
            <select aria-label="ผลการเทียบ" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={checkId} onChange={(e) => setCheckId(e.target.value)}>
              {data.checks.map((c) => { const r = data.recreations.find((x) => x.id === c.recreationId); return <option key={c.id} value={c.id}>{new Date(c.createdAt).toLocaleString('th-TH')} · {r?.originalName ?? '?'} · {c.overall ?? '-'}/100</option>; })}
            </select></label>
          {check && result && <Result pid={pid} check={check} onDeleted={async () => { setCheck(null); setCheckId(''); const d = await load(); if (d?.checks[0]) setCheckId(d.checks[0].id); }} />}
        </Card>
      )}
      {!data.checks.length && !data.recreations.length && <EmptyState icon={GitCompare} title="ยังไม่มีการเทียบ" text="อัปโหลดวิดีโอที่สร้างใหม่ แล้วกด “เริ่มเทียบ”" />}
      <ConfirmDialog open={!!delRec} danger title="ลบวิดีโอที่สร้างใหม่?" text="ไฟล์และผลการเทียบที่เกี่ยวข้องจะถูกลบ (ไม่กระทบวิดีโอต้นฉบับ)" confirmLabel="ลบ"
        onConfirm={async () => { const id = delRec!; setDelRec(null); try { await api.deleteRecreation(pid, id); if (recId === id) setRecId(''); const d = await load(); if (d) { setRecId((r) => r || d.recreations[0]?.id || ''); setCheckId((c) => (d.checks.some((x) => x.id === c) ? c : d.checks[0]?.id ?? '')); } } catch (e: any) { setErr(e.message); } }} onCancel={() => setDelRec(null)} />
    </div>
  );
}

function SideBySide({ pid, recId }: { pid: string; recId: string }) {
  const a = useRef<HTMLVideoElement>(null), b = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  async function toggle() {
    const x = a.current, y = b.current; if (!x || !y) return;
    if (playing) { x.pause(); y.pause(); setPlaying(false); return; }
    // เริ่มพร้อมกันตามสัดส่วนความยาว (เหมือนการจับคู่ฉากที่ใช้เทียบ)
    if (x.duration && y.duration) y.currentTime = (x.currentTime / x.duration) * y.duration;
    y.muted = true;
    try { await Promise.all([x.play(), y.play()]); setPlaying(true); } catch { setPlaying(false); }
  }
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">เล่นเทียบกัน</h2>
        <Button onClick={toggle}>{playing ? <Pause className="size-4" /> : <Play className="size-4" />}{playing ? 'หยุดทั้งคู่' : 'เล่นพร้อมกัน'}</Button></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <figure><figcaption className="mb-1 text-xs text-muted">ต้นฉบับ</figcaption><video ref={a} src={api.videoUrl(pid)} controls playsInline preload="metadata" className="aspect-video w-full rounded-xl bg-black" onEnded={() => setPlaying(false)} /></figure>
        <figure><figcaption className="mb-1 text-xs text-muted">วิดีโอที่สร้างใหม่ (ปิดเสียงตอนเล่นพร้อมกัน)</figcaption><video ref={b} src={api.recreationUrl(pid, recId)} controls playsInline preload="metadata" className="aspect-video w-full rounded-xl bg-black" /></figure>
      </div>
    </Card>
  );
}

const bar = (v: number) => (v >= 0.75 ? 'bg-emerald-500' : v >= 0.5 ? 'bg-amber-500' : 'bg-red-500');
function Dims({ dims }: { dims: Partial<Record<Dim, number>> }) {
  return (
    <div className="space-y-1">{DIMS.filter((d) => dims[d] !== undefined).map((d) => (
      <div key={d} className="flex items-center gap-2 text-xs"><span className="w-36 shrink-0 text-muted">{DIM_TH[d]}</span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-panel2"><div className={`h-full ${bar(dims[d]!)}`} style={{ width: `${Math.round(dims[d]! * 100)}%` }} /></div>
        <span className="w-8 text-right tabular-nums">{Math.round(dims[d]! * 100)}</span></div>))}</div>
  );
}

function Result({ pid, check, onDeleted }: { pid: string; check: CheckFull; onDeleted: () => void }) {
  const r = check.result; const [del, setDel] = useState(false);
  const avg = useMemo(() => Object.fromEntries(Object.entries(r.dimAverages).map(([k, v]) => [k, (v as number) / 100])) as Partial<Record<Dim, number>>, [r]);
  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div data-testid="overall" className="text-4xl font-bold tabular-nums">{r.overall ?? '-'}<span className="text-base font-normal text-muted"> / 100</span></div>
        <div className="text-xs text-muted">คะแนนรวมเชิงสถิติ ({r.engine}, {r.samples} เฟรม/ฉาก, เลื่อนเวลา {r.offset}s)<br />ใช้เทียบ “ครั้งที่แก้” กับ “ครั้งก่อน” ไม่ใช่คำตัดสินว่าดีหรือไม่ดี</div>
        <Button variant="ghost" className="ml-auto" aria-label="ลบผลการเทียบนี้" onClick={() => setDel(true)}><Trash2 className="size-4" /></Button>
      </div>
      <Dims dims={avg} />
      {r.general.length > 0 && <div data-testid="general"><div className="mb-1 text-sm font-medium">ข้อสังเกตทั่วไป</div><ul className="list-disc space-y-1 pl-5 text-sm text-amber-100">{r.general.map((g) => <li key={g.text}>{g.text}</li>)}</ul></div>}
      <div className="text-sm font-medium">รายฉาก</div>
      <ul className="space-y-3">{r.scenes.map((s) => <SceneRow key={s.sceneId} pid={pid} cid={check.id} s={s} />)}</ul>
      {r.suggestions.length > 0 && (
        <div data-testid="suggestions"><div className="mb-1 text-sm font-medium">ข้อเสนอแนะการปรับปรุง <span className="text-xs font-normal text-muted">(สรุปจากตัวเลขด้านบน ไม่ใช่ความเห็นของ AI)</span></div>
          <ul className="space-y-2">{r.suggestions.map((s, i) => (
            <li key={i} className="rounded-xl border border-line p-3 text-sm">{s.text}
              <div className="mt-2"><Link to={`/projects/${pid}/prompts`}><Button><Wand2 className="size-4" />ไปแก้ Prompt</Button></Link></div></li>))}</ul></div>)}
      <div><div className="mb-1 text-sm font-medium text-muted">ไม่ได้ประเมินด้วยวิธีนี้</div><div className="flex flex-wrap gap-2">{r.notEvaluated.map((x) => <Badge key={x}>{x}</Badge>)}</div></div>
      <Link className="inline-block text-sm text-accent underline" to={`/projects/${pid}/export`}>ส่งออกรายงานนี้ที่ Export Center</Link>
      <ConfirmDialog open={del} danger title="ลบผลการเทียบนี้?" text="ลบเฉพาะผลการเทียบครั้งนี้" confirmLabel="ลบ" onConfirm={async () => { setDel(false); await api.deleteCheck(pid, check.id); onDeleted(); }} onCancel={() => setDel(false)} />
    </div>
  );
}

function SceneRow({ pid, cid, s }: { pid: string; cid: string; s: CheckScene }) {
  return (
    <li data-testid="check-scene" className="rounded-2xl border border-line bg-panel2/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone="accent">Scene {s.idx + 1}</Badge><span className="text-xs text-muted">{fmtTime(s.start)}–{fmtTime(s.end)} ↔ วิดีโอใหม่ {fmtTime(s.recStart)}–{fmtTime(s.recEnd)}</span>
        <span className="ml-auto text-lg font-semibold tabular-nums">{s.score ?? '-'}</span></div>
      {s.error ? <p className="text-sm text-red-300">{s.error}</p> : (<>
        <img loading="lazy" src={api.checkImage(pid, cid, s.idx)} alt={`เทียบ Scene ${s.idx + 1}: ต้นฉบับ วิดีโอใหม่ และความต่าง`} className="w-full rounded-xl bg-black" />
        <div className="mb-2 mt-1 grid grid-cols-3 text-center text-[11px] text-muted"><span>ต้นฉบับ</span><span>วิดีโอใหม่</span><span>ความต่าง (สว่าง = ต่างมาก)</span></div>
        <Dims dims={s.dims} />
        {s.findings.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-100">{s.findings.map((f) => <li key={f.text}>{f.text}</li>)}</ul> : <p className="mt-2 text-sm text-emerald-300">ไม่พบความต่างที่เกินเกณฑ์ในเมตริกที่ตรวจ</p>}
      </>)}
    </li>
  );
}
