import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, Plus, Trash2, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useJobs } from '../hooks';
import type { NeedsApproval, Project, Segment, SegKind, TranscribePreview, TranscriptData } from '../types';
import ProjectShell from '../components/ProjectShell';
import { JobStatus } from '../components/JobStatus';
import { TimeField } from '../components/TimeField';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

const KIND_TH: Record<SegKind, string> = { speech: 'เสียงพูด', music: 'ดนตรี', sfx: 'เอฟเฟกต์', ambient: 'บรรยากาศ', silence: 'ช่วงเงียบ', sound: 'เสียงอื่น (ยังไม่จำแนก)' };
const KIND_COLOR: Record<SegKind, string> = { speech: 'bg-accent/70', music: 'bg-pink-500/60', sfx: 'bg-orange-500/60', ambient: 'bg-teal-500/50', silence: 'bg-slate-700/60', sound: 'bg-amber-500/40' };
const SRC_TH = { asr: 'ถอดเสียงอัตโนมัติ', detected: 'ตรวจจับจากสัญญาณเสียง', manual: 'เพิ่มเอง' } as const;

export default function AudioAnalyzer() {
  return (
    <ProjectShell title="Audio Analyzer" subtitle="ถอดเสียงพูดพร้อมเวลา ตรวจช่วงเงียบ และแก้ไข Transcript เอง">
      {(p) => <Audio project={p} />}
    </ProjectShell>
  );
}

function Audio({ project }: { project: Project }) {
  const pid = project.id;
  const v = project.video!;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [data, setData] = useState<TranscriptData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opErr, setOpErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [onlySpeech, setOnlySpeech] = useState(false);
  const load = useCallback(async () => { try { setData(await api.transcript(pid)); setError(null); } catch (e: any) { setError(e.message); } }, [pid]);
  useEffect(() => { load(); }, [load]);
  const { latest, active, refresh } = useJobs(pid, (j) => { if (j.kind === 'transcribe') load(); });
  const seek = (t: number) => { if (videoRef.current) { videoRef.current.currentTime = t; videoRef.current.play().catch(() => {}); } };
  const total = v.duration;

  const segs = useMemo(() => (data?.segments ?? []).filter((s) => !onlySpeech || s.kind === 'speech'), [data, onlySpeech]);
  const patch = async (s: Segment, b: object) => { setOpErr(null); try { const n = await api.patchSegment(pid, s.id, b); setData((d) => d && { ...d, segments: d.segments.map((x) => (x.id === n.id ? n : x)).sort((a, b2) => a.start - b2.start) }); } catch (e: any) { setOpErr(e.message); await load(); } };
  const remove = async (s: Segment) => { setOpErr(null); try { await api.deleteSegment(pid, s.id); setData((d) => d && { ...d, segments: d.segments.filter((x) => x.id !== s.id) }); } catch (e: any) { setOpErr(e.message); } };
  const add = async () => {
    setOpErr(null);
    const st = Math.min(now, Math.max(0, total - 0.5));
    try { await api.addSegment(pid, { start: st, end: Math.min(total, st + 2), kind: 'speech', text: '' }); await load(); } catch (e: any) { setOpErr(e.message); }
  };
  async function apply() {
    setOpErr(null); setMsg(null);
    try { const r = await api.applyTranscript(pid); setMsg(`เติมบทพูด/เสียงลง ${r.updated} Scene แล้ว${r.skipped ? ` (ข้าม ${r.skipped} Scene ที่ไม่มีข้อมูลเสียงหรือคุณแก้ไขเอง)` : ''}`); } catch (e: any) { setOpErr(e.message); }
  }

  const a = data?.analysis;
  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-line bg-black">
        <video ref={videoRef} controls playsInline preload="metadata" src={api.videoUrl(pid)} className="mx-auto max-h-[40vh] w-full" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} />
      </div>

      {!v.hasAudio ? (
        <EmptyState icon={AudioLines} title="วิดีโอนี้ไม่มีแทร็กเสียง" text="ไม่มีเสียงให้ถอดหรือวิเคราะห์ — คุณยังเพิ่มรายการเองได้ในหน้านี้ไม่ได้ เพราะไม่มีเสียงอ้างอิง" />
      ) : (
        <>
          <TranscribeCard project={project} data={data} onStarted={refresh} busy={!!active('transcribe')} />
          <JobStatus job={latest('transcribe')} title="ถอดเสียง / วิเคราะห์เสียง" onChanged={refresh} />
          {latest('transcribe')?.status === 'done' && latest('transcribe')!.result?.partial && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">ถอดเสียงได้ไม่ครบ: {latest('transcribe')!.result.note}</p>}
        </>
      )}

      {!data ? (error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-40" />) : (
        <section>
          {a && (
            <Card>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone="accent">{a.engine === 'local' ? 'ในเครื่อง' : 'API'}</Badge>
                <span>{a.model}{a.providerName ? ` · ${a.providerName}` : ''}</span>
                {a.language && <Badge>ภาษา: {a.language}</Badge>}
                <Badge>ช่วงที่วิเคราะห์ {fmtTime(a.rangeStart)}–{fmtTime(a.rangeEnd)}</Badge>
                {a.partial && <Badge tone="warn">ไม่ครบ</Badge>}
              </div>
              <p className="mt-2 text-xs text-muted">ข้อความมาจากการถอดเสียงอัตโนมัติ อาจผิดพลาด (ชื่อเฉพาะ, ภาษาปะปน, เสียงเบา) กรุณาตรวจและแก้ไข · “ช่วงเงียบ” ตรวจจากระดับสัญญาณเสียง · “เสียงอื่น” คือช่วงที่มีเสียงแต่ไม่ใช่เสียงพูด ระบบ<b>ไม่เดา</b>ว่าเป็นดนตรีหรือเอฟเฟกต์ — คุณระบุเองได้</p>
            </Card>
          )}

          {data.segments.length > 0 && (
            <div className="mt-4">
              <div className="flex h-8 overflow-hidden rounded-xl border border-line bg-panel2" role="list" aria-label="Timeline เสียง">
                {data.segments.map((s) => (
                  <button key={s.id} role="listitem" onClick={() => seek(s.start)} title={`${KIND_TH[s.kind]} ${fmtTime(s.start, true)}–${fmtTime(s.end, true)}`}
                    style={{ position: 'relative', flex: 'none', width: 0 }} className="p-0" aria-hidden="true" tabIndex={-1} />
                ))}
                <div className="relative h-full w-full">
                  {data.segments.map((s) => (
                    <button key={'b' + s.id} onClick={() => seek(s.start)} title={`${KIND_TH[s.kind]} ${fmtTime(s.start, true)}–${fmtTime(s.end, true)}`} aria-label={`${KIND_TH[s.kind]} ${fmtTime(s.start)}`}
                      style={{ left: `${(s.start / total) * 100}%`, width: `${Math.max(0.4, ((s.end - s.start) / total) * 100)}%` }} className={`absolute top-0 h-full border-r border-bg ${KIND_COLOR[s.kind]} hover:brightness-125`} />
                  ))}
                  <div className="pointer-events-none absolute top-0 h-full w-0.5 bg-white" style={{ left: `${Math.min(100, (now / total) * 100)}%` }} />
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-muted">{(Object.keys(KIND_TH) as SegKind[]).map((k) => <span key={k} className="flex items-center gap-1"><i className={`inline-block size-2.5 rounded-sm ${KIND_COLOR[k]}`} />{KIND_TH[k]}</span>)}</div>
            </div>
          )}

          <div className="mb-3 mt-5 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-medium">Transcript <span className="text-sm font-normal text-muted">({segs.length})</span></h2>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={onlySpeech} onChange={(e) => setOnlySpeech(e.target.checked)} />เฉพาะเสียงพูด</label>
            <Button onClick={add} disabled={!v.hasAudio}><Plus className="size-4" />เพิ่มที่ {fmtTime(now, true)}</Button>
            <Button onClick={apply} disabled={!data.analysis}><Wand2 className="size-4" />เติมลง Scene</Button>
          </div>
          {msg && <p role="status" className="mb-2 text-sm text-emerald-300">{msg} <Link className="underline" to={`/projects/${pid}/scenes`}>ดูที่ Scene Analyzer</Link></p>}
          {opErr && <p role="alert" className="mb-2 text-sm text-red-300">{opErr}</p>}

          {segs.length === 0 ? <EmptyState icon={AudioLines} title="ยังไม่มี Transcript" text="เริ่มถอดเสียงด้านบน หรือเพิ่มรายการเองจากตำแหน่งที่กำลังเล่น" /> : (
            <ul className="space-y-3">
              {segs.map((s) => <SegRow key={s.id + ':' + s.start + s.end + s.kind + s.text + s.speaker} s={s} max={total} playing={now >= s.start && now < s.end} onSeek={() => seek(s.start)} onPatch={(b) => patch(s, b)} onDelete={() => remove(s)} />)}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function SegRow({ s, max, playing, onSeek, onPatch, onDelete }: { s: Segment; max: number; playing: boolean; onSeek: () => void; onPatch: (b: object) => void; onDelete: () => void }) {
  const [text, setText] = useState(s.text); const [spk, setSpk] = useState(s.speaker ?? '');
  const [del, setDel] = useState(false);
  return (
    <li data-testid="segment" className={`rounded-2xl border bg-panel p-3 ${playing ? 'border-accent' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="ชนิดเสียง" value={s.kind} onChange={(e) => onPatch({ kind: e.target.value })} className="min-h-10 rounded-lg border border-line bg-panel2 px-2 text-sm text-white">
          {(Object.keys(KIND_TH) as SegKind[]).map((k) => <option key={k} value={k}>{KIND_TH[k]}</option>)}
        </select>
        <Badge tone={s.source === 'manual' ? 'warn' : 'neutral'}>{SRC_TH[s.source]}</Badge>
        {s.edited && s.source !== 'manual' && <Badge tone="warn">แก้ไขแล้ว</Badge>}
        <button onClick={onSeek} className="ml-auto min-h-10 rounded-lg px-3 text-xs text-muted hover:text-white">เล่นช่วงนี้</button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <TimeField label={`เริ่ม segment ${s.id}`} value={s.start} max={max} onCommit={(t) => onPatch({ start: t })} />
        <TimeField label={`สิ้นสุด segment ${s.id}`} value={s.end} max={max} onCommit={(t) => onPatch({ end: t })} />
      </div>
      {(s.kind === 'speech' || s.text) && (
        <>
          <textarea aria-label={`ข้อความ segment ${s.id}`} value={text} rows={2} maxLength={4000} onChange={(e) => setText(e.target.value)} onBlur={() => text !== s.text && onPatch({ text })}
            className="mt-2 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" placeholder="ข้อความที่พูด" />
          <input aria-label={`ผู้พูด segment ${s.id}`} value={spk} maxLength={60} onChange={(e) => setSpk(e.target.value)} onBlur={() => spk !== (s.speaker ?? '') && onPatch({ speaker: spk || null })}
            className="mt-2 min-h-10 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent" placeholder="ผู้พูด (ไม่บังคับ ระบบไม่ได้ระบุผู้พูดให้อัตโนมัติ)" />
        </>
      )}
      <div className="mt-2 text-right"><Button variant="danger" onClick={() => setDel(true)}><Trash2 className="size-4" />ลบ</Button></div>
      <ConfirmDialog open={del} danger title="ลบรายการนี้?" text="ลบเฉพาะรายการใน Transcript (ไม่กระทบไฟล์วิดีโอ)" confirmLabel="ลบ" onConfirm={() => { setDel(false); onDelete(); }} onCancel={() => setDel(false)} />
    </li>
  );
}

function TranscribeCard({ project, data, onStarted, busy }: { project: Project; data: TranscriptData | null; onStarted: () => void; busy: boolean }) {
  const pid = project.id;
  const [engine, setEngine] = useState<'local' | 'api'>('api');
  const [model, setModel] = useState('base');
  const [providerId, setProviderId] = useState('');
  const [lang, setLang] = useState('');
  const [silence, setSilence] = useState(true);
  const [preview, setPreview] = useState<TranscribePreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [approval, setApproval] = useState<NeedsApproval[] | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const hasApi = !!data?.engines.api.some((p) => p.audioModel);
  useEffect(() => { if (data && !hasApi && data.engines.local.available) setEngine('local'); }, [data, hasApi]);
  const body = useMemo(() => ({ engine, providerId: providerId || null, localModel: model, language: lang.trim().toLowerCase() || null, detectSilence: silence }), [engine, providerId, model, lang, silence]);
  useEffect(() => {
    let live = true; setPreview(null);
    if (lang.trim() && !/^[a-zA-Z]{2,3}$/.test(lang.trim())) { setErr('รหัสภาษาต้องเป็นตัวอักษร 2–3 ตัว เช่น th, en'); return; }
    setErr(null);
    api.transcribePreview(pid, body).then((r) => live && setPreview(r)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [pid, body, lang]);

  async function start(approved: string[] = [], replaceOk = false) {
    if (!replaceOk && (data?.analysis || data?.segments.some((s) => s.source !== 'manual'))) { setConfirmReplace(true); return; }
    setStarting(true); setErr(null);
    try { await api.transcribe(pid, { ...body, approvedProviders: approved }); setApproval(null); onStarted(); }
    catch (e: any) { if (e instanceof ApiError && e.body?.code === 'needs_approval') setApproval(e.body.needsApproval); else setErr(e.message); }
    finally { setStarting(false); }
  }
  const field = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent';
  const apiProviders = data?.engines.api.filter((p) => p.audioModel) ?? [];
  return (
    <Card>
      <h2 className="mb-1 font-medium">ถอดเสียง</h2>
      <p className="mb-3 text-xs text-muted">ใช้ช่วงวิเคราะห์ที่ตั้งไว้ ({fmtTime(project.analysisStart ?? 0)}–{fmtTime(project.analysisEnd ?? project.video!.duration)}) · การถอดเสียงใหม่จะแทนที่ผลอัตโนมัติเดิม แต่คงรายการที่คุณเพิ่ม/แก้ไว้</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted">วิธีถอดเสียง
          <select className={field} value={engine} onChange={(e) => setEngine(e.target.value as any)}>
            <option value="local">Whisper ในเครื่อง (faster-whisper){data && !data.engines.local.available ? ' — ยังไม่ได้ติดตั้ง' : ''}</option>
            <option value="api">Whisper API (OpenAI-compatible){data && !hasApi ? ' — ยังไม่ได้ตั้งค่า' : ''}</option>
          </select>
        </label>
        {engine === 'local' ? (
          <label className="text-xs text-muted">ขนาดโมเดล (ใหญ่ = แม่นขึ้นแต่ช้าและกินทรัพยากร)
            <select className={field} value={model} onChange={(e) => setModel(e.target.value)}>{(data?.engines.local.models ?? ['base']).map((m) => <option key={m}>{m}</option>)}</select>
          </label>
        ) : (
          <label className="text-xs text-muted">Provider
            <select className={field} value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              <option value="">อัตโนมัติ (ตามลำดับความสำคัญ)</option>
              {apiProviders.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.audioModel} · {p.tier === 'paid' ? 'มีค่าใช้จ่าย' : p.tier === 'free' ? 'Free tier' : 'ในเครื่อง'}</option>)}
            </select>
          </label>
        )}
        <label className="text-xs text-muted">ภาษาในคลิป (เว้นว่าง = ให้โมเดลตรวจเอง)
          <input className={field} value={lang} maxLength={3} onChange={(e) => setLang(e.target.value)} placeholder="เช่น th, en, ja" aria-label="รหัสภาษา" />
        </label>
        <label className="flex min-h-11 items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={silence} onChange={(e) => setSilence(e.target.checked)} />ตรวจช่วงเงียบ / เสียงที่ไม่ใช่เสียงพูด</label>
      </div>

      <div className="mt-3 rounded-xl bg-panel2/60 p-3 text-sm" aria-live="polite">
        {preview ? (engine === 'api' ? (
          <div>
            <div>ความยาวที่ส่ง <b>{fmtTime(preview.seconds)}</b> · เรียก API <b>{preview.requests}</b> ครั้ง (ช่วงละ 8 นาที)</div>
            {preview.provider ? <div className="mt-1 flex flex-wrap items-center gap-1.5">ใช้: <b>{preview.provider.name}</b> ({preview.provider.audioModel})<Badge tone={preview.provider.tier === 'paid' ? 'warn' : 'ok'}>{preview.provider.tier === 'paid' ? 'มีค่าใช้จ่าย' : 'Free tier'}</Badge>
              {preview.provider.quota.dailyLimit !== null && <span className="text-xs text-muted">โควตาวันนี้เหลือ {preview.provider.quota.remainingDay}/{preview.provider.quota.dailyLimit}</span>}</div>
              : <div className="mt-1 text-amber-300">ไม่มี Provider ที่ถอดเสียงได้: {preview.reasons?.join('; ') || 'ยังไม่ได้ตั้งค่า'} — <Link className="underline" to="/settings">ตั้งค่าที่ API Settings</Link></div>}
          </div>
        ) : (
          <div>{preview.local?.available ? <>ใช้ CPU ของเซิร์ฟเวอร์ ไม่เรียก API · {preview.note}</> : <span className="text-amber-300">เซิร์ฟเวอร์ยังไม่ได้ติดตั้ง faster-whisper (pip install faster-whisper) — เลือกวิธี API แทนได้</span>}</div>
        )) : err ? null : <span className="text-muted">กำลังคำนวณ…</span>}
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
      <div className="mt-3"><Button variant="primary" onClick={() => start()} loading={starting} disabled={busy || !preview || (engine === 'local' && !preview.local?.available) || (engine === 'api' && !apiProviders.length && !approval)}><AudioLines className="size-4" />เริ่มถอดเสียง</Button></div>

      {approval && (
        <div role="alertdialog" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <div className="flex items-start gap-2 text-sm text-amber-100"><AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>งานนี้ต้องใช้บริการที่ <b>อาจมีค่าใช้จ่าย</b>: {approval.map((a) => `${a.name} (${a.model})`).join(', ')}
              <div className="mt-1 text-xs text-amber-200/80">ประมาณสูงสุด {preview?.requests ?? '?'} คำขอ การอนุมัติมีผลเฉพาะงานนี้</div></div></div>
          <div className="mt-3 flex justify-end gap-2"><Button onClick={() => setApproval(null)}>ไม่อนุมัติ</Button><Button variant="primary" loading={starting} onClick={() => start(approval.map((a) => a.id), true)}>อนุมัติสำหรับงานนี้</Button></div>
        </div>
      )}
      <ConfirmDialog open={confirmReplace} title="แทนที่ผลถอดเสียงเดิม?" text="ผลถอดเสียงและช่วงเงียบที่ระบบสร้างไว้จะถูกแทนที่ รายการที่คุณเพิ่มหรือแก้ไขเองจะยังอยู่" confirmLabel="ถอดเสียงใหม่" onConfirm={() => { setConfirmReplace(false); start([], true); }} onCancel={() => setConfirmReplace(false)} />
    </Card>
  );
}
