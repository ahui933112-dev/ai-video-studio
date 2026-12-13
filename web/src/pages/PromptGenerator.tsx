import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ClipboardCopy, Download, FileText, RefreshCw, Sparkles } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { ElBasis, PromptScene, PromptsData, Project } from '../types';
import ProjectShell from '../components/ProjectShell';
import { Badge, Button, Card, EmptyState, ErrorState, ProgressBar, Skeleton } from '../components/ui';
import { copyText, downloadText, fmtTime } from '../utils';

export const BASIS_TH: Record<ElBasis, string> = { analysis: 'จากการวิเคราะห์', transcript: 'จากบทถอดเสียง', derived: 'ระบบประกอบจากข้อมูล', default: 'ค่าเริ่มต้น', user: 'คุณแก้ไข', unspecified: 'ไม่ระบุ' };
const BASIS_TONE: Record<ElBasis, 'ok' | 'neutral' | 'accent' | 'warn' | 'bad'> = { analysis: 'ok', transcript: 'ok', derived: 'neutral', default: 'neutral', user: 'warn', unspecified: 'bad' };

export default function PromptGenerator() {
  return (
    <ProjectShell title="Prompt Generator" subtitle="สร้าง Prompt ต่อ Scene จากข้อมูลที่ตรวจพบจริง 21 องค์ประกอบ แล้วจัดรูปแบบตามแพลตฟอร์ม">
      {(p) => <Generator project={p} />}
    </ProjectShell>
  );
}

export function sceneBlock(s: PromptScene, withNeg = true) {
  const o = s.output!;
  return [`=== Scene ${s.idx + 1} (${fmtTime(s.start)}–${fmtTime(s.end)}, ${s.duration.toFixed(1)}s; แนะนำ ${o.extras.recommendedDuration}s${o.extras.shots > 1 ? `, ${o.extras.shots} ช็อต` : ''}) ===`, o.prompt, withNeg && o.negative ? `\nNegative: ${o.negative}` : '', o.extras.audio ? `\nAudio:\n${o.extras.audio}` : ''].filter((x) => x !== '').join('\n');
}

function Generator({ project }: { project: Project }) {
  const pid = project.id;
  const [sp, setSp] = useSearchParams();
  const platform = sp.get('platform') ?? 'generic';
  const [data, setData] = useState<PromptsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opErr, setOpErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const load = useCallback(async () => { try { setData(await api.prompts(pid, platform)); setError(null); } catch (e: any) { setError(e.message); } }, [pid, platform]);
  useEffect(() => { setData(null); load(); }, [load]);
  const adapter = data?.adapters.find((a) => a.id === platform);
  const generated = data?.scenes.filter((s) => s.output) ?? [];

  async function gen() {
    setBusy(true); setOpErr(null); setMsg(null);
    try { const r = await api.generatePrompts(pid, { platform, overwriteEdited: overwrite }); setMsg(`สร้าง Prompt ${r.generated} Scene${r.keptEdited ? ` (คงองค์ประกอบที่คุณแก้ไว้ ${r.keptEdited} ช่อง)` : ''}`); await load(); }
    catch (e: any) { setOpErr(e.message); } finally { setBusy(false); }
  }
  const all = () => generated.map((s) => sceneBlock(s)).join('\n\n');
  async function copyAll() { setMsg((await copyText(all())) ? 'คัดลอก Prompt ทั้งหมดแล้ว' : null); if (!msg) setOpErr(null); }

  return (
    <div className="space-y-5">
      <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
        หน้านี้สร้าง “ข้อความ Prompt” ให้คุณนำไปวางในเครื่องมือสร้างวิดีโอเอง — <b>ระบบไม่ได้เชื่อมต่อหรือสั่งสร้างวิดีโอ</b>ผ่าน Veo / Kling / Runway
        และไม่เดาข้อมูลที่ไม่มี: ช่องที่ไม่มีข้อมูลจะเป็น “ไม่ระบุ”
      </p>

      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">แพลตฟอร์มเป้าหมาย
            <select aria-label="แพลตฟอร์ม" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={platform} onChange={(e) => setSp({ platform: e.target.value })}>
              {(data?.adapters ?? [{ id: 'generic', name: 'Generic AI Video Generator' }]).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <Button variant="primary" onClick={gen} loading={busy} disabled={!data}><Sparkles className="size-4" />{generated.length ? 'สร้าง/รีเฟรชทุก Scene' : 'สร้าง Prompt ทุก Scene'}</Button>
          </div>
        </div>
        {adapter && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-muted">{adapter.notes.map((n) => <li key={n}>{n}</li>)}<li>ความยาวคลิปโดยประมาณ {adapter.clip.min}–{adapter.clip.max} วินาที · Negative Prompt: {adapter.supportsNegative ? 'มีช่องแยก' : 'ไม่มีช่องแยก'}</li></ul>}
        <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />เขียนทับองค์ประกอบ/ข้อความที่ฉันแก้ไว้ตอนรีเฟรช</label>
        {generated.length > 0 && <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={copyAll}><ClipboardCopy className="size-4" />คัดลอกทุก Prompt</Button>
          <Button onClick={() => downloadText(`prompts-${platform}.txt`, all())}><Download className="size-4" />ดาวน์โหลดทั้งหมด (.txt)</Button>
        </div>}
        {msg && <p role="status" className="mt-2 text-sm text-emerald-300">{msg}</p>}
        {opErr && <p role="alert" className="mt-2 text-sm text-red-300">{opErr}</p>}
      </Card>

      {!data ? (error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />) :
        data.scenes.length === 0 ? <EmptyState icon={FileText} title="ยังไม่มี Scene" text="ตรวจจับและวิเคราะห์ Scene ก่อน แล้วกลับมาสร้าง Prompt" action={<Link to={`/projects/${pid}/scenes`}><Button variant="primary">ไปที่ Scene Analyzer</Button></Link>} /> : (
          <ul className="space-y-4">{data.scenes.map((s) => <SceneCard key={s.sceneId + (s.output?.updatedAt ?? '')} pid={pid} s={s} data={data} platform={platform} onChanged={load} />)}</ul>
        )}
    </div>
  );
}

function SceneCard({ pid, s, data, platform, onChanged }: { pid: string; s: PromptScene; data: PromptsData; platform: string; onChanged: () => void }) {
  const o = s.output;
  const [prompt, setPrompt] = useState(o?.prompt ?? '');
  const [neg, setNeg] = useState(o?.negative ?? '');
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const filled = data.elements.length - (s.missing?.length ?? data.elements.length) - 1 + 1; // negativePrompt นับเป็นมีเสมอ
  const total = data.elements.length;
  const flash = (m: string) => { setDone(m); setTimeout(() => setDone(null), 1500); };
  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); onChanged(); } catch (e: any) { setErr(e.message); } };
  return (
    <li data-testid="prompt-scene" className="rounded-2xl border border-line bg-panel p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone="accent">Scene {s.idx + 1}</Badge><span className="text-sm text-muted">{fmtTime(s.start)}–{fmtTime(s.end)} · {s.duration.toFixed(1)}s</span>
        {o && <Badge>{o.extras.shots > 1 ? `แนะนำ ${o.extras.shots} ช็อต` : `แนะนำ ${o.extras.recommendedDuration}s`}</Badge>}
        {o?.edited && <Badge tone="warn">{o.source === 'improved' ? 'ปรับปรุงแล้ว' : 'แก้ไขเอง'}</Badge>}
        {s.pendingImprovement && <Link to={`/projects/${pid}/improver?scene=${s.sceneId}&platform=${platform}`}><Badge tone="accent">มีข้อเสนอปรับปรุงรอตัดสินใจ</Badge></Link>}
      </div>
      {!o ? <p className="text-sm text-muted">ยังไม่ได้สร้าง Prompt ของ Scene นี้ — กด “สร้าง Prompt ทุก Scene” ด้านบน</p> : (
        <>
          <div className="mb-3"><div className="mb-1 flex justify-between text-xs text-muted"><span>ข้อมูลครบ {filled}/{total} องค์ประกอบ</span>{s.missing && s.missing.length > 0 && <span>ไม่ระบุ: {s.missing.join(', ')}</span>}</div><ProgressBar value={(filled / total) * 100} /></div>
          {o.extras.warnings.map((w) => <p key={w} className="mb-1 text-xs text-amber-300">⚠ {w}</p>)}
          <label className="block text-xs text-muted">Scene Prompt
            <textarea aria-label={`Prompt Scene ${s.idx + 1}`} rows={7} value={prompt} maxLength={12000} onChange={(e) => setPrompt(e.target.value)} onBlur={() => prompt !== o.prompt && run(() => api.patchPrompt(pid, s.sceneId, platform, { prompt }))}
              className="mt-1 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" />
          </label>
          <label className="mt-2 block text-xs text-muted">Negative Prompt {!data.adapters.find((a) => a.id === platform)?.supportsNegative && <span className="text-amber-300">(แพลตฟอร์มนี้ไม่มีช่อง Negative — แสดงไว้อ้างอิง)</span>}
            <textarea aria-label={`Negative Scene ${s.idx + 1}`} rows={2} value={neg} maxLength={3000} onChange={(e) => setNeg(e.target.value)} onBlur={() => neg !== o.negative && run(() => api.patchPrompt(pid, s.sceneId, platform, { negative: neg }))}
              className="mt-1 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={async () => flash((await copyText(prompt)) ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้')}>{done ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />}{done ?? 'คัดลอก Prompt'}</Button>
            <Button onClick={() => downloadText(`scene-${s.idx + 1}-${platform}.txt`, sceneBlock({ ...s, output: { ...o, prompt, negative: neg } }))}><Download className="size-4" />ดาวน์โหลด</Button>
            <Link to={`/projects/${pid}/improver?scene=${s.sceneId}&platform=${platform}`}><Button><Sparkles className="size-4" />ปรับปรุงด้วย Improver</Button></Link>
            {o.edited && <Button variant="ghost" onClick={() => run(() => api.rerenderPrompt(pid, s.sceneId, platform))}><RefreshCw className="size-4" />สร้างข้อความใหม่จากองค์ประกอบ</Button>}
          </div>
          {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
          <details className="mt-3 rounded-xl border border-line">
            <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm">Output อื่น ๆ (กล้อง · การเคลื่อนไหว · เสียง · ภาพอ้างอิงตัวละคร)</summary>
            <div className="space-y-2 px-3 pb-3 text-sm">
              <Extra label="Camera Instructions" v={o.extras.camera} /><Extra label="Motion Instructions" v={o.extras.motion} /><Extra label="Audio Instructions" v={o.extras.audio} />
              <Extra label="Character Reference" v={o.extras.characterReference} />
              <Extra label="Recommended Duration" v={`${o.extras.recommendedDuration} วินาที${o.extras.shots > 1 ? ` (แบ่งเป็น ${o.extras.shots} ช็อต)` : ''}`} />
            </div>
          </details>
          <details className="mt-2 rounded-xl border border-line">
            <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm">องค์ประกอบ 21 ข้อ (แก้ไขได้)</summary>
            <div className="space-y-2 px-3 pb-3">
              {data.elements.map((e) => {
                const el = s.elements?.[e.key];
                return <ElementRow key={e.key + (el?.text ?? '')} label={e.th} k={e.key} sceneNo={s.idx + 1} text={el?.text ?? ''} basis={el?.basis ?? 'unspecified'} onCommit={(v) => run(() => api.patchPromptElements(pid, s.sceneId, { [e.key]: v }))} />;
              })}
            </div>
          </details>
        </>
      )}
    </li>
  );
}

const Extra = ({ label, v }: { label: string; v: string }) => (
  <div><div className="text-xs text-muted">{label}</div><div className="whitespace-pre-wrap break-words">{v || <span className="text-muted">ไม่ระบุ</span>}</div></div>
);

function ElementRow({ label, k, sceneNo, text, basis, onCommit }: { label: string; k: string; sceneNo: number; text: string; basis: ElBasis; onCommit: (v: string) => void }) {
  const [v, setV] = useState(text);
  const tone = useMemo(() => BASIS_TONE[basis], [basis]);
  return (
    <label className="block text-xs text-muted"><span className="mr-2">{label}</span><Badge tone={tone}>{BASIS_TH[basis]}</Badge>
      <textarea aria-label={`${k} Scene ${sceneNo}`} rows={1} value={v} maxLength={3000} placeholder="ไม่ระบุ" onChange={(e) => setV(e.target.value)} onBlur={() => v !== text && onCommit(v)}
        className="mt-1 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" />
    </label>
  );
}
