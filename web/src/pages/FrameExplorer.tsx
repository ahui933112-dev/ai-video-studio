import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Columns3, X, ZoomIn, Trash2, Play, Sparkles } from 'lucide-react';
import { api } from '../api';
import { useDebounced, useJobs } from '../hooks';
import type { ExtractPreview, FrameAnalysis, FrameInfo, FramesPage, Project, Scene } from '../types';
import { AiRunDialog } from '../components/AiRunDialog';
import { BasisBadge } from '../components/Basis';
import ProjectShell from '../components/ProjectShell';
import { JobStatus } from '../components/JobStatus';
import { TimeField } from '../components/TimeField';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

const PRESETS = [
  { key: 'i0.25', label: 'ทุก 0.25 วินาที', mode: 'interval', interval: 0.25 },
  { key: 'i0.5', label: 'ทุก 0.5 วินาที', mode: 'interval', interval: 0.5 },
  { key: 'i1', label: 'ทุก 1 วินาที', mode: 'interval', interval: 1 },
  { key: 'i2', label: 'ทุก 2 วินาที', mode: 'interval', interval: 2 },
  { key: 'custom', label: 'กำหนดช่วงเวลาเอง', mode: 'interval', interval: 1 },
  { key: 'keyframes', label: 'Keyframes อัตโนมัติ', mode: 'keyframes' },
  { key: 'scenes', label: 'เฟรมที่ภาพเปลี่ยน (Scene change)', mode: 'scenes' },
  { key: 'all', label: 'ทุกเฟรม', mode: 'all' },
] as const;

const PAGE = 120;

export default function FrameExplorer() {
  return (
    <ProjectShell title="Frame Explorer" subtitle="แยกเฟรมจากวิดีโอด้วย FFmpeg แล้วเรียกดูเป็น Timeline">
      {(p) => <Explorer project={p} />}
    </ProjectShell>
  );
}

function Explorer({ project }: { project: Project }) {
  const pid = project.id;
  const v = project.video!;
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['key']>('i1');
  const [custom, setCustom] = useState('1');
  const [threshold, setThreshold] = useState('0.3');
  const [maxFrames, setMaxFrames] = useState('2000');
  const [rs, setRs] = useState(project.analysisStart ?? 0);
  const [re, setRe] = useState(project.analysisEnd ?? v.duration);
  const [preview, setPreview] = useState<ExtractPreview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [page, setPage] = useState<FramesPage | null>(null);
  const [pageErr, setPageErr] = useState<string | null>(null);
  const [loadingPage, setLoadingPage] = useState(true);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [viewer, setViewer] = useState<number | null>(null);
  const [confirmStart, setConfirmStart] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [analyzed, setAnalyzed] = useState<Map<number, { reusedFrom: number | null }>>(new Map());
  const [aiSel, setAiSel] = useState<null | 'selected' | 'all'>(null);
  const [version, setVersion] = useState(0); // เปลี่ยนเมื่อแยกเฟรมชุดใหม่ เพื่อ bust cache รูป

  const sel = PRESETS.find((p) => p.key === preset)!;
  const body = useMemo(() => {
    const interval = preset === 'custom' ? Number(custom) : 'interval' in sel ? sel.interval : undefined;
    return { mode: sel.mode, interval, threshold: preset === 'scenes' ? Number(threshold) : undefined, maxFrames: Number(maxFrames), rangeStart: rs, rangeEnd: re };
  }, [preset, custom, threshold, maxFrames, rs, re, sel]);
  const dBody = useDebounced(body, 350);

  const loadPage = useCallback(async (q: { offset?: number; near?: number }, silent = false) => {
    if (!silent) setLoadingPage(true);
    try { setPage(await api.frames(pid, { limit: PAGE, ...q })); setPageErr(null); }
    catch (e: any) { setPageErr(e.message); } finally { setLoadingPage(false); }
  }, [pid]);

  const loadAnalyzed = useCallback(() => { api.analyzedFrames(pid).then((a) => setAnalyzed(new Map(a.map((x) => [x.idx, { reusedFrom: x.reusedFrom }])))).catch(() => {}); }, [pid]);
  const { jobs, latest, active, refresh } = useJobs(pid, (j) => {
    if (j.kind === 'extract_frames' && j.status === 'done') { setSelected(new Set()); loadPage({ offset: 0 }, true).then(() => setVersion((x) => x + 1)); loadAnalyzed(); }
    if (j.kind === 'analyze_frames') loadAnalyzed();
  });
  void jobs;
  const busyJob = active('extract_frames');

  useEffect(() => { loadPage({ offset: 0 }); api.scenes(pid).then(setScenes).catch(() => {}); loadAnalyzed(); }, [pid, loadPage, loadAnalyzed]);

  useEffect(() => {
    const invalid = !(dBody.rangeEnd! > dBody.rangeStart!) || (dBody.mode === 'interval' && !(dBody.interval! >= 0.04)) || !(dBody.maxFrames >= 1);
    if (invalid) { setPreview(null); setPreviewErr('ตรวจสอบค่าที่กรอก (ช่วงเวลา, ระยะห่าง, จำนวนสูงสุด)'); return; }
    let live = true;
    api.extractPreview(pid, dBody).then((r) => { if (live) { setPreview(r); setPreviewErr(null); } }).catch((e) => live && setPreviewErr(e.message));
    return () => { live = false; };
  }, [pid, dBody]);

  const hasFrames = !!page?.frameSet;
  async function start() {
    setConfirmStart(false); setBusy(true); setFormErr(null);
    try { await api.extract(pid, body); refresh(); } catch (e: any) { setFormErr(e.message); } finally { setBusy(false); }
  }
  async function clear() {
    setConfirmClear(false);
    try { await api.clearFrames(pid); setSelected(new Set()); await loadPage({ offset: 0 }); } catch (e: any) { setPageErr(e.message); }
  }
  async function downloadZip() {
    setBusy(true);
    try {
      const blob = await api.framesZip(pid, [...selected].sort((a, b) => a - b));
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'frames.zip'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e: any) { setPageErr(e.message); } finally { setBusy(false); }
  }
  const sceneOf = (ts: number) => scenes.find((s, i) => ts >= s.start && (ts < s.end || i === scenes.length - 1));
  const toggle = (idx: number) => setSelected((s) => { const n = new Set(s); n.has(idx) ? n.delete(idx) : n.add(idx); return n; });
  const field = 'min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm outline-none focus:border-accent';

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="mb-1 font-medium">แยกเฟรม</h2>
        <p className="mb-4 text-xs text-muted">การแยกเฟรมเป็นคนละขั้นตอนกับการส่งภาพไปวิเคราะห์ด้วย AI จึงไม่เสียค่าใช้จ่ายและไม่ใช้ API</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" onClick={() => setPreset(p.key)} aria-pressed={preset === p.key}
              className={`min-h-11 rounded-xl border px-2.5 py-2 text-left text-sm transition ${preset === p.key ? 'border-accent bg-accent/15 text-white' : 'border-line bg-panel2 text-muted hover:border-accent/50'}`}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {preset === 'custom' && <label className="text-xs text-muted">ทุกกี่วินาที<input className={field + ' mt-1'} type="number" min={0.04} step={0.05} value={custom} onChange={(e) => setCustom(e.target.value)} /></label>}
          {preset === 'scenes' && <label className="text-xs text-muted">ความไวการเปลี่ยนภาพ (0.05–0.95, น้อย = ไวขึ้น)<input className={field + ' mt-1'} type="number" min={0.05} max={0.95} step={0.05} value={threshold} onChange={(e) => setThreshold(e.target.value)} /></label>}
          <label className="text-xs text-muted">จำนวนเฟรมสูงสุด<input className={field + ' mt-1'} type="number" min={1} max={20000} value={maxFrames} onChange={(e) => setMaxFrames(e.target.value)} /></label>
          <div className="text-xs text-muted">เริ่ม<div className="mt-1"><TimeField label="เวลาเริ่มแยกเฟรม" value={rs} max={v.duration} onCommit={setRs} /></div></div>
          <div className="text-xs text-muted">สิ้นสุด<div className="mt-1"><TimeField label="เวลาสิ้นสุดแยกเฟรม" value={re} max={v.duration} onCommit={setRe} /></div></div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => (hasFrames ? setConfirmStart(true) : start())} loading={busy} disabled={!!busyJob || !preview}>เริ่มแยกเฟรม</Button>
          <span className="text-sm text-muted" aria-live="polite">
            {previewErr ? <span className="text-red-300">{previewErr}</span>
              : preview ? (preview.estimatedFrames != null ? <>ประมาณ <b className="text-white">{preview.estimatedFrames.toLocaleString()}</b> เฟรม{preview.exceedsMax && <span className="text-amber-300"> (เกินขีดจำกัด จะหยุดที่ {preview.maxFrames.toLocaleString()})</span>}</>
                : 'จำนวนเฟรมขึ้นกับเนื้อหาวิดีโอ ไม่ทราบก่อนประมวลผล') : '…'}
          </span>
        </div>
        {formErr && <p role="alert" className="mt-3 text-sm text-red-300">{formErr}</p>}
        <div className="mt-4"><JobStatus job={latest('extract_frames')} title="แยกเฟรม" onChanged={refresh} /></div>
      </Card>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-medium">เฟรมทั้งหมด {page?.frameSet && <span className="text-sm font-normal text-muted">({page.total.toLocaleString()} เฟรม · {page.frameSet.mode === 'interval' ? `ทุก ${page.frameSet.params.interval} วินาที` : page.frameSet.mode})</span>}</h2>
          {hasFrames && (
            <>
              <div className="w-32"><TimeField label="ไปยังเวลา" value={0} max={v.duration} onCommit={(t) => loadPage({ near: t })} /></div>
              <Button onClick={() => setSelected(new Set(page!.frames.map((f) => f.idx)))}>เลือกทั้งหน้า</Button>
              <Button onClick={() => setSelected(new Set())} disabled={!selected.size}>ล้างที่เลือก</Button>
              <Button onClick={downloadZip} disabled={!selected.size || selected.size > 500} loading={busy}><Download className="size-4" />ZIP ({selected.size})</Button>
              <Button onClick={() => setAiSel('selected')} disabled={!selected.size || !!active('analyze_frames')}><Sparkles className="size-4" />วิเคราะห์ที่เลือกด้วย AI ({selected.size})</Button>
              <Button onClick={() => setAiSel('all')} disabled={!!active('analyze_frames')}><Sparkles className="size-4" />วิเคราะห์ทั้งหมดด้วย AI</Button>
              <Button variant="danger" onClick={() => setConfirmClear(true)} aria-label="ลบเฟรมทั้งหมด"><Trash2 className="size-4" /></Button>
            </>
          )}
        </div>

        {hasFrames && <div className="mb-3"><JobStatus job={latest('analyze_frames')} title="วิเคราะห์เฟรมด้วย AI" onChanged={refresh} /></div>}
        {loadingPage ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">{Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="aspect-video" />)}</div>
        ) : pageErr ? <ErrorState message={pageErr} onRetry={() => loadPage({ offset: page?.offset ?? 0 })} />
        : !hasFrames ? <EmptyState icon={Play} title="ยังไม่ได้แยกเฟรม" text="เลือกรูปแบบด้านบนแล้วกด “เริ่มแยกเฟรม”" />
        : (
          <>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {page!.frames.map((f) => {
                const sc = sceneOf(f.ts); const on = selected.has(f.idx);
                return (
                  <li key={f.idx} className={`group relative overflow-hidden rounded-xl border bg-panel2 ${on ? 'border-accent ring-2 ring-accent/50' : 'border-line'}`}>
                    <button type="button" onClick={() => setViewer(f.idx)} className="block w-full" aria-label={`เปิดเฟรม ${f.idx} เวลา ${fmtTime(f.ts, true)}`}>
                      <img src={api.frameThumb(pid, f.idx, `?v=${version}`)} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                    </button>
                    <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[11px]">
                      <span className="tabular-nums text-slate-200">{fmtTime(f.ts, true)}</span>
                      <span className="flex items-center gap-1">{analyzed.has(f.idx) && <span title="วิเคราะห์ด้วย AI แล้ว" aria-label="วิเคราะห์แล้ว"><Sparkles className="size-3.5 text-accent" /></span>}{sc && <Badge tone="accent">S{sc.idx + 1}</Badge>}</span>
                    </div>
                    <label className="absolute left-1 top-1 grid size-9 cursor-pointer place-items-center rounded-lg bg-black/60">
                      <input type="checkbox" checked={on} onChange={() => toggle(f.idx)} className="size-4 accent-violet-500" aria-label={`เลือกเฟรม ${f.idx}`} />
                    </label>
                  </li>
                );
              })}
            </ul>
            {page!.total > PAGE && (
              <div className="mt-4 flex items-center justify-center gap-3 text-sm">
                <Button onClick={() => loadPage({ offset: Math.max(0, page!.offset - PAGE) })} disabled={page!.offset === 0}><ChevronLeft className="size-4" />ก่อนหน้า</Button>
                <span className="tabular-nums text-muted">{page!.offset + 1}–{Math.min(page!.total, page!.offset + PAGE)} / {page!.total}</span>
                <Button onClick={() => loadPage({ offset: page!.offset + PAGE })} disabled={page!.offset + PAGE >= page!.total}>ถัดไป<ChevronRight className="size-4" /></Button>
              </div>
            )}
          </>
        )}
      </section>

      <AiRunDialog open={aiSel !== null} onClose={() => setAiSel(null)} projectId={pid} kind="frames" title="วิเคราะห์เฟรมด้วย AI"
        selection={aiSel === 'all' ? { all: true } : { frameIdxs: [...selected].sort((a, b) => a - b) }} onStarted={() => refresh()} />
      {viewer !== null && page && <Viewer pid={pid} idx={viewer} total={page.total} version={version} analyzedHas={analyzed.has(viewer)} onAnalyze={() => { setSelected(new Set([viewer])); setViewer(null); setAiSel('selected'); }} onClose={() => setViewer(null)} onGo={setViewer} selected={selected.has(viewer)} onToggle={() => toggle(viewer)} />}
      <ConfirmDialog open={confirmStart} title="แทนที่เฟรมชุดเดิม?" text="การแยกเฟรมใหม่จะลบเฟรมชุดเดิมของโปรเจกต์นี้ (Scene ที่ตรวจจับไว้ไม่ถูกลบ)" confirmLabel="แยกเฟรมใหม่" onConfirm={start} onCancel={() => setConfirmStart(false)} />
      <ConfirmDialog open={confirmClear} danger title="ลบเฟรมทั้งหมด?" text="ไฟล์ภาพเฟรมทั้งหมดของโปรเจกต์จะถูกลบ แยกใหม่ได้ภายหลัง" confirmLabel="ลบ" onConfirm={clear} onCancel={() => setConfirmClear(false)} />
    </div>
  );
}

function Viewer({ pid, idx, total, version, analyzedHas, onAnalyze, onClose, onGo, selected, onToggle }: { pid: string; idx: number; total: number; version: number; analyzedHas: boolean; onAnalyze: () => void; onClose: () => void; onGo: (i: number) => void; selected: boolean; onToggle: () => void }) {
  const [meta, setMeta] = useState<FrameInfo[]>([]);
  const [zoom, setZoom] = useState(1);
  const [compare, setCompare] = useState(false);
  useEffect(() => { api.frames(pid, { offset: Math.max(0, idx - 2), limit: 3 }).then((r) => setMeta(r.frames)).catch(() => setMeta([])); setZoom(1); }, [pid, idx]);
  const go = useCallback((d: number) => { const n = idx + d; if (n >= 1 && n <= total) onGo(n); }, [idx, total, onGo]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [go, onClose]);
  const cur = meta.find((m) => m.idx === idx);
  const [an, setAn] = useState<FrameAnalysis | null>(null);
  const [anErr, setAnErr] = useState<string | null>(null);
  useEffect(() => {
    setAn(null); setAnErr(null);
    if (!analyzedHas) return;
    let live = true;
    api.frameAnalysis(pid, idx).then((a) => live && setAn(a)).catch((e) => live && setAnErr(e.message));
    return () => { live = false; };
  }, [pid, idx, analyzedHas]);
  const img = (i: number, label: string) => (
    <figure className="min-w-0">
      <div className="overflow-auto rounded-lg bg-black"><img src={api.frameImage(pid, i) + `?v=${version}`} alt={label} style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} className="block" /></div>
      <figcaption className="mt-1 text-center text-xs text-muted">{label} · {fmtTime(meta.find((m) => m.idx === i)?.ts ?? 0, true)}</figcaption>
    </figure>
  );
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label="ดูเฟรม">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <span className="mr-auto px-2 text-sm tabular-nums">เฟรม {idx}/{total}{cur && ` · ${fmtTime(cur.ts, true)}`}</span>
        <Button onClick={() => go(-1)} disabled={idx <= 1} aria-label="เฟรมก่อนหน้า"><ChevronLeft className="size-4" /></Button>
        <Button onClick={() => go(1)} disabled={idx >= total} aria-label="เฟรมถัดไป"><ChevronRight className="size-4" /></Button>
        <Button onClick={() => setZoom((z) => (z >= 3 ? 1 : z + 1))} aria-label="ขยาย"><ZoomIn className="size-4" />{zoom}×</Button>
        <Button onClick={() => setCompare((c) => !c)} aria-pressed={compare}><Columns3 className="size-4" />เทียบ</Button>
        <Button onClick={onAnalyze}><Sparkles className="size-4" />{analyzedHas ? 'วิเคราะห์ซ้ำ' : 'วิเคราะห์ด้วย AI'}</Button>
        <Button onClick={onToggle} aria-pressed={selected}>{selected ? 'เลือกแล้ว' : 'เลือก'}</Button>
        <a href={api.frameDownload(pid, idx)}><Button><Download className="size-4" />ดาวน์โหลด</Button></a>
        <Button onClick={onClose} aria-label="ปิด"><X className="size-4" /></Button>
      </div>
      <div className="flex-1 overflow-auto p-3">
        {compare ? (
          <div className="grid gap-3 md:grid-cols-3">
            {idx > 1 ? img(idx - 1, 'ก่อนหน้า') : <div />}
            {img(idx, 'ปัจจุบัน')}
            {idx < total ? img(idx + 1, 'ถัดไป') : <div />}
          </div>
        ) : <div className="mx-auto max-w-5xl">{img(idx, 'เฟรม')}</div>}
        {analyzedHas && (
          <div className="mx-auto mt-4 max-w-5xl rounded-xl border border-line bg-panel p-3 text-sm" aria-label="ผลวิเคราะห์ด้วย AI">
            <h3 className="mb-2 font-medium">ผลวิเคราะห์ด้วย AI</h3>
            {anErr ? <p className="text-red-300">{anErr}</p> : !an ? <p className="text-muted">กำลังโหลด…</p> : (
              <div className="space-y-2">
                <p className="text-xs text-muted">{an.provider} · {an.model}{an.cached ? ' · ผลจาก cache' : ''}{an.reusedFrom ? ` · ใช้ผลร่วมกับเฟรม ${an.reusedFrom} (ภาพเกือบเหมือนกัน)` : ''} — ข้อความทั้งหมดเป็นผลจาก AI ไม่ใช่ข้อเท็จจริงที่ยืนยันแล้ว</p>
                {Object.entries(an.fields).map(([k, f]) => (
                  <div key={k} className="flex flex-wrap items-start gap-2"><span className="w-36 shrink-0 text-xs text-muted">{FIELD_LABEL[k] ?? k}</span><span className="min-w-0 flex-1 break-words">{f.text || '—'}</span><BasisBadge basis={f.basis} /></div>
                ))}
                {an.objects.length > 0 && <div className="flex flex-wrap items-start gap-2"><span className="w-36 shrink-0 text-xs text-muted">วัตถุ</span><ul className="min-w-0 flex-1">{an.objects.map((o, i) => <li key={i} className="break-words">{o.name}{o.description ? ` — ${o.description}` : ''} <BasisBadge basis={o.basis} /></li>)}</ul></div>}
                {an.characters.length > 0 && <div className="flex flex-wrap items-start gap-2"><span className="w-36 shrink-0 text-xs text-muted">ตัวละคร</span><ul className="min-w-0 flex-1">{an.characters.map((c, i) => <li key={i} className="break-words">{Object.entries(c).filter(([k, v]) => v && k !== 'basis').map(([k, v]) => `${k}: ${v}`).join(' · ')}</li>)}</ul></div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const FIELD_LABEL: Record<string, string> = {
  description: 'คำอธิบาย', cameraAngle: 'มุมกล้อง', cameraMovement: 'การเคลื่อนไหวกล้อง', lighting: 'แสง', colorGrading: 'โทนสี', background: 'พื้นหลัง',
  environment: 'สภาพแวดล้อม', visualStyle: 'สไตล์ภาพ', composition: 'การจัดองค์ประกอบ', mood: 'อารมณ์/บรรยากาศ', text: 'ข้อความในภาพ', motionChanges: 'การเคลื่อนไหว',
};
