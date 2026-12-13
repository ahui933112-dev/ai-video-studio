import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Sparkles, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import type { NeedsApproval, PromptImprovement, PromptsData, Project, Provider } from '../types';
import ProjectShell from '../components/ProjectShell';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

const FOCUS: [string, string][] = [['camera', 'กล้อง'], ['character', 'ตัวละคร'], ['motion', 'การเคลื่อนไหว'], ['lighting', 'แสง/สี'], ['environment', 'ฉาก/พื้นหลัง'], ['transition', 'การเปลี่ยนฉาก'], ['missing', 'หาข้อมูลที่ขาด']];

export default function PromptImprover() {
  return (
    <ProjectShell title="Prompt Improver" subtitle="ให้ AI ช่วยเกลา Prompt โดยไม่แต่งข้อมูลเพิ่ม — คุณเป็นคนตัดสินใจรับหรือปฏิเสธเสมอ">
      {(p) => <Improver project={p} />}
    </ProjectShell>
  );
}

/** เปรียบเทียบระดับคำแบบ LCS — แสดงส่วนที่ถูกลบ/เพิ่ม */
export function wordDiff(a: string, b: string) {
  const x = a.split(/(\s+)/), y = b.split(/(\s+)/);
  if (x.length * y.length > 250000) return { left: [{ t: a, k: 'same' as const }], right: [{ t: b, k: 'same' as const }] };
  const dp = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const left: { t: string; k: 'same' | 'del' }[] = [], right: { t: string; k: 'same' | 'add' }[] = [];
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { left.push({ t: x[i]!, k: 'same' }); right.push({ t: y[j]!, k: 'same' }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) left.push({ t: x[i++]!, k: 'del' });
    else right.push({ t: y[j++]!, k: 'add' });
  }
  while (i < x.length) left.push({ t: x[i++]!, k: 'del' });
  while (j < y.length) right.push({ t: y[j++]!, k: 'add' });
  return { left, right };
}

function Improver({ project }: { project: Project }) {
  const pid = project.id;
  const [sp, setSp] = useSearchParams();
  const platform = sp.get('platform') ?? 'generic';
  const sceneId = sp.get('scene') ?? '';
  const [data, setData] = useState<PromptsData | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'rewrite' | 'review'>('rewrite');
  const [focus, setFocus] = useState<string[]>([]);
  const [providerId, setProviderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [approval, setApproval] = useState<NeedsApproval[] | null>(null);
  const [result, setResult] = useState<{ imp: PromptImprovement; cached: boolean } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = async () => { try { const [d, p] = await Promise.all([api.prompts(pid, platform), api.providers()]); setData(d); setProviders(p.providers.filter((x) => x.enabled)); setError(null); } catch (e: any) { setError(e.message); } };
  useEffect(() => { setData(null); load(); /* eslint-disable-next-line */ }, [pid, platform]);
  const scenes = useMemo(() => data?.scenes.filter((s) => s.output) ?? [], [data]);
  const scene = scenes.find((s) => s.sceneId === sceneId) ?? null;
  useEffect(() => { setResult(scene?.pendingImprovement ? { imp: scene.pendingImprovement, cached: false } : null); setNote(null); setErr(null); }, [scene?.sceneId, scene?.pendingImprovement?.id, platform]); // eslint-disable-line

  async function run(approved: string[] = []) {
    if (!scene) return;
    setBusy(true); setErr(null); setNote(null);
    try {
      const r = await api.improvePrompt(pid, scene.sceneId, platform, { mode, focus, providerId: providerId || null, approvedProviders: approved });
      setApproval(null); setResult({ imp: r.improvement, cached: r.cached });
    } catch (e: any) {
      if (e instanceof ApiError && e.body?.code === 'needs_approval') setApproval(e.body.needsApproval);
      else setErr(e.message);
    } finally { setBusy(false); }
  }
  async function decide(d: 'accept' | 'reject') {
    if (!result) return;
    setBusy(true); setErr(null);
    try { await api.decideImprovement(pid, result.imp.id, d); setNote(d === 'accept' ? 'ใช้ข้อความที่ปรับปรุงแล้ว บันทึกใน Prompt ของ Scene นี้' : 'ปฏิเสธข้อเสนอแล้ว Prompt เดิมไม่เปลี่ยน'); setResult(null); await load(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const diff = useMemo(() => (result?.imp.improved ? wordDiff(result.imp.original, result.imp.improved) : null), [result]);

  if (!data) return error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />;
  if (!scenes.length) return <EmptyState icon={Sparkles} title="ยังไม่มี Prompt ให้ปรับปรุง" text="สร้าง Prompt ใน Prompt Generator ก่อน" action={<Link to={`/projects/${pid}/prompts`}><Button variant="primary">ไปที่ Prompt Generator</Button></Link>} />;
  const toggle = (k: string) => setFocus((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]));

  return (
    <div className="space-y-5">
      <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
        Improver ใช้โมเดล AI ที่คุณตั้งไว้ใน API Settings และ <b>ไม่รับประกันว่าความหมายเดิมถูกเก็บครบ</b> — ระบบตรวจเฉพาะรหัสตัวละคร/วัตถุ คำพูดในเครื่องหมายคำพูด ตัวเลขวินาที และความยาว กรุณาอ่านเทียบกับต้นฉบับก่อนกดใช้
      </p>
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-muted">แพลตฟอร์ม
            <select aria-label="แพลตฟอร์ม" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={platform} onChange={(e) => setSp({ platform: e.target.value, ...(sceneId ? { scene: sceneId } : {}) })}>
              {data.adapters.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select></label>
          <label className="text-xs text-muted">Scene
            <select aria-label="Scene" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={sceneId} onChange={(e) => setSp({ platform, scene: e.target.value })}>
              <option value="">— เลือก Scene —</option>
              {scenes.map((s) => <option key={s.sceneId} value={s.sceneId}>Scene {s.idx + 1} ({fmtTime(s.start)}–{fmtTime(s.end)}){s.pendingImprovement ? ' • มีข้อเสนอรอ' : ''}</option>)}
            </select></label>
          <label className="text-xs text-muted">โหมด
            <select aria-label="โหมด" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={mode} onChange={(e) => setMode(e.target.value as 'rewrite' | 'review')}>
              <option value="rewrite">เขียนใหม่ให้ชัดขึ้น (rewrite)</option><option value="review">ตรวจหาจุดอ่อนเท่านั้น (ไม่แก้ข้อความ)</option>
            </select></label>
        </div>
        {scene && (<>
          <fieldset className="mt-3"><legend className="text-xs text-muted">เน้นปรับ (ไม่เลือก = ทุกด้าน)</legend>
            <div className="mt-1 flex flex-wrap gap-2">{FOCUS.map(([k, th]) => (
              <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${focus.includes(k) ? 'border-accent bg-accent/15' : 'border-line'}`}>
                <input type="checkbox" className="size-4 accent-violet-500" checked={focus.includes(k)} onChange={() => toggle(k)} />{th}</label>))}</div></fieldset>
          <label className="mt-3 block text-xs text-muted">Provider
            <select aria-label="Provider" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              <option value="">อัตโนมัติ (ฟรี/ในเครื่องก่อน — มีค่าใช้จ่ายต้องอนุมัติ)</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model} · {p.tier === 'paid' ? 'มีค่าใช้จ่าย' : p.tier === 'free' ? 'Free tier' : 'ในเครื่อง'}</option>)}
            </select></label>
          {!providers.length && <p className="mt-2 text-sm text-amber-300">ยังไม่มี Provider ที่เปิดใช้งาน — <Link className="underline" to="/settings">ไปตั้งค่า API Settings</Link></p>}
          <div className="mt-3"><Button variant="primary" loading={busy} onClick={() => run()} disabled={!providers.length}><Sparkles className="size-4" />{mode === 'rewrite' ? 'ปรับปรุง Prompt' : 'ตรวจ Prompt'}</Button>
            <span className="ml-2 text-xs text-muted">ใช้ 1 คำขอ AI</span></div>
        </>)}
        {approval && (
          <div role="alertdialog" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <div className="flex items-start gap-2 text-sm text-amber-100"><AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>งานนี้ต้องใช้บริการที่ <b>อาจมีค่าใช้จ่าย</b>: {approval.map((a) => `${a.name} (${a.model})`).join(', ')}<div className="mt-1 text-xs text-amber-200/80">ใช้ 1 คำขอ การอนุมัติมีผลเฉพาะครั้งนี้</div></div></div>
            <div className="mt-3 flex justify-end gap-2"><Button onClick={() => setApproval(null)}>ไม่อนุมัติ</Button><Button variant="primary" loading={busy} onClick={() => run(approval.map((a) => a.id))}>อนุมัติสำหรับครั้งนี้</Button></div>
          </div>)}
        {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
        {note && <p role="status" className="mt-2 text-sm text-emerald-300">{note}</p>}
      </Card>

      {!scene ? <p className="text-sm text-muted">เลือก Scene เพื่อเริ่ม</p> : (
        <Card>
          <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone="accent">Scene {scene.idx + 1}</Badge>{scene.output?.source === 'improved' && <Badge tone="warn">ปรับปรุงแล้ว</Badge>}</div>
          {!result ? (<><div className="text-xs text-muted">Prompt ปัจจุบัน</div><pre data-testid="current-prompt" className="mt-1 whitespace-pre-wrap break-words rounded-xl bg-panel2 p-3 text-sm">{scene.output!.prompt}</pre></>) : (
            <div data-testid="improvement">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                <Badge tone="ok">ผลจาก {result.imp.provider ?? '?'} · {result.imp.model ?? '?'}</Badge>{result.cached && <Badge>ผลเดิมจากแคช (ไม่เสียคำขอ)</Badge>}<Badge>{result.imp.mode === 'rewrite' ? 'rewrite' : 'review'}</Badge></div>
              {result.imp.result.warnings.length > 0 && (
                <div role="alert" className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100"><b>คำเตือนความครบถ้วน</b><ul className="mt-1 list-disc pl-5">{result.imp.result.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>)}
              {diff ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <div><div className="mb-1 text-xs text-muted">ต้นฉบับ</div><div data-testid="orig" className="whitespace-pre-wrap break-words rounded-xl bg-panel2 p-3 text-sm">{diff.left.map((w, i) => <span key={i} className={w.k === 'del' ? 'bg-red-500/25 line-through' : ''}>{w.t}</span>)}</div></div>
                  <div><div className="mb-1 text-xs text-muted">ที่ปรับปรุง</div><div data-testid="improved" className="whitespace-pre-wrap break-words rounded-xl bg-panel2 p-3 text-sm">{diff.right.map((w, i) => <span key={i} className={w.k === 'add' ? 'bg-emerald-500/25' : ''}>{w.t}</span>)}</div></div>
                </div>) : (<><div className="text-xs text-muted">Prompt ปัจจุบัน (โหมดตรวจไม่แก้ข้อความ)</div><pre className="mt-1 whitespace-pre-wrap break-words rounded-xl bg-panel2 p-3 text-sm">{result.imp.original}</pre></>)}
              {!!result.imp.result.changes?.length && <List title="สิ่งที่เปลี่ยน" items={result.imp.result.changes.map((c) => `${c.area}: ${c.description}`)} />}
              {!!result.imp.result.issues?.length && <List title="จุดที่ควรแก้" items={result.imp.result.issues.map((c) => `${c.area}: ${c.problem} → ${c.suggestion}`)} />}
              {!!result.imp.result.missing.length && <List title="ข้อมูลที่ยังขาด (ระบบไม่เดาให้ — เติมได้ที่ Prompt Generator)" items={result.imp.result.missing} />}
              <div className="mt-3 flex flex-wrap gap-2">
                {result.imp.improved && <Button variant="primary" loading={busy} onClick={() => decide('accept')}><Check className="size-4" />ใช้ข้อความนี้</Button>}
                <Button loading={busy} onClick={() => decide('reject')}><X className="size-4" />{result.imp.improved ? 'ปฏิเสธ' : 'ปิดผลการตรวจ'}</Button>
              </div>
            </div>)}
        </Card>)}
    </div>
  );
}

const List = ({ title, items }: { title: string; items: string[] }) => (
  <div className="mt-3"><div className="text-xs text-muted">{title}</div><ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>
);
