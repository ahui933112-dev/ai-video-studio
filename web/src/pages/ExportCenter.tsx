import { useCallback, useEffect, useState } from 'react';
import { Archive, ClipboardCopy, Download, PackageOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import type { ExportItem, ExportManifest, Project } from '../types';
import ProjectShell from '../components/ProjectShell';
import { Badge, Button, Card, ErrorState, Skeleton } from '../components/ui';
import { copyText } from '../utils';

const FMT_TH: Record<string, string> = { txt: 'TXT', json: 'JSON', csv: 'CSV', srt: 'SRT', md: 'Markdown' };
const FIX: Record<string, { to: string; label: string }> = {
  storyboard: { to: 'scenes', label: 'ไปที่ Scene Analyzer' }, prompts: { to: 'prompts', label: 'ไปที่ Prompt Generator' }, characters: { to: 'scenes', label: 'ไปที่ Scene Analyzer' },
  objects: { to: 'scenes', label: 'ไปที่ Scene Analyzer' }, transcript: { to: 'audio', label: 'ไปที่ Audio Analyzer' }, report: { to: 'scenes', label: 'ไปที่ Scene Analyzer' }, checker: { to: 'checker', label: 'ไปที่ Recreation Checker' },
};

export default function ExportCenter() {
  return (
    <ProjectShell title="Export Center" subtitle="ส่งออกข้อมูลจริงของโปรเจกต์เป็นไฟล์ — รายการที่ยังไม่มีข้อมูลจะบอกเหตุผลและไม่ถูกสร้างเป็นไฟล์เปล่า">
      {(p) => <Center project={p} />}
    </ProjectShell>
  );
}

function Center({ project }: { project: Project }) {
  const pid = project.id;
  const [m, setM] = useState<ExportManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [platform, setPlatform] = useState('generic');
  const [sel, setSel] = useState<string[]>([]);
  const [video, setVideo] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => { try { const d = await api.exportManifest(pid); setM(d); setError(null); setSel((s) => (s.length ? s.filter((x) => d.items.find((i) => i.id === x)?.available) : d.items.filter((i) => i.available).map((i) => i.id))); const pl = d.items.find((i) => i.id === 'prompts')?.platforms; if (pl?.length) setPlatform((p) => (pl.includes(p) ? p : pl[0]!)); } catch (e: any) { setError(e.message); } }, [pid]);
  useEffect(() => { load(); }, [load]);

  async function copy(item: string, format: string) {
    setErr(null); setMsg(null);
    try { const t = await api.exportText(pid, item, format, platform); setMsg((await copyText(t)) ? `คัดลอก ${item} (${FMT_TH[format]}) แล้ว` : 'คัดลอกไม่ได้ในเบราว์เซอร์นี้ — ใช้ปุ่มดาวน์โหลดแทน'); } catch (e: any) { setErr(e.message); }
  }
  if (!m) return error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />;
  const avail = m.items.filter((i) => i.available);
  const promptItem = m.items.find((i) => i.id === 'prompts')!;
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="space-y-5">
      <Card>
        <h2 className="mb-2 font-semibold">ส่งออกทั้งหมดเป็น ZIP</h2>
        <fieldset><legend className="text-xs text-muted">เลือกรายการ (ภาพอ้างอิงตัวละคร/วัตถุที่ตัดจากเฟรมจริงจะรวมให้อัตโนมัติ)</legend>
          <div className="mt-1 flex flex-wrap gap-2">{m.items.map((i) => (
            <label key={i.id} className={`flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm ${!i.available ? 'opacity-50' : sel.includes(i.id) ? 'cursor-pointer border-accent bg-accent/15' : 'cursor-pointer border-line'}`}>
              <input type="checkbox" className="size-4 accent-violet-500" disabled={!i.available} checked={sel.includes(i.id)} onChange={() => toggle(i.id)} />{i.label}</label>))}</div></fieldset>
        <label className="mt-2 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={video} onChange={(e) => setVideo(e.target.checked)} />รวมวิดีโอต้นฉบับ ({project.video ? `${(project.video.sizeBytes / 1048576).toFixed(1)} MB` : '-'}) — ปกติไม่รวมเพื่อให้ไฟล์เล็ก</label>
        <div className="mt-2 flex flex-wrap gap-2">
          {sel.length || video ? <a href={api.exportZipUrl(pid, sel, video)} download><Button variant="primary"><Archive className="size-4" />ดาวน์โหลด ZIP ({sel.length} รายการ)</Button></a> : <Button variant="primary" disabled><Archive className="size-4" />ดาวน์โหลด ZIP</Button>}
          {promptItem.available && <Button onClick={() => copy('prompts', 'txt')}><ClipboardCopy className="size-4" />คัดลอก Prompt ทั้งหมด ({m.platforms.find((p) => p.id === platform)?.name})</Button>}
          {m.items.find((i) => i.id === 'storyboard')!.available && <a href={api.exportFileUrl(pid, 'storyboard', 'txt')} download><Button><Download className="size-4" />Export Storyboard</Button></a>}
        </div>
        {!avail.length && <p className="mt-2 text-sm text-amber-200">ยังไม่มีข้อมูลให้ส่งออก — ประมวลผลวิดีโอก่อน</p>}
        {msg && <p role="status" className="mt-2 text-sm text-emerald-300">{msg}</p>}
        {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
        <p className="mt-2 text-xs text-muted">ไฟล์ ZIP มี README และ manifest.json ที่ระบุรายการที่ข้ามไปพร้อมเหตุผล ไม่มี API key หรือข้อมูลลับ</p>
      </Card>

      <ul className="space-y-3">{m.items.map((i) => (
        <li key={i.id} data-testid={`export-${i.id}`}><ItemCard pid={pid} i={i} platform={platform} setPlatform={setPlatform} platforms={m.platforms} onCopy={copy} /></li>))}</ul>
    </div>
  );
}

function ItemCard({ pid, i, platform, setPlatform, platforms, onCopy }: { pid: string; i: ExportItem; platform: string; setPlatform: (p: string) => void; platforms: { id: string; name: string }[]; onCopy: (item: string, f: string) => void }) {
  const fix = FIX[i.id]!;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2"><PackageOpen className="size-4 text-accent" /><span className="font-medium">{i.label}</span>{i.available ? <Badge tone="ok">พร้อมส่งออก</Badge> : <Badge tone="warn">ยังไม่มีข้อมูล</Badge>}</div>
      {!i.available ? (
        <p className="mt-2 text-sm text-muted">{i.reason} <Link className="text-accent underline" to={`/projects/${pid}/${fix.to}`}>{fix.label}</Link></p>
      ) : (<>
        {i.id === 'prompts' && (
          <label className="mt-2 block text-xs text-muted">แพลตฟอร์ม (เฉพาะที่สร้าง Prompt ไว้แล้ว)
            <select aria-label="แพลตฟอร์มที่ส่งออก" className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white" value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {platforms.filter((p) => i.platforms?.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}
        <div className="mt-2 flex flex-wrap gap-2">{i.formats.map((f) => (
          <span key={f} className="inline-flex gap-1">
            <a href={api.exportFileUrl(pid, i.id, f, platform)} download aria-label={`ดาวน์โหลด ${i.label} ${FMT_TH[f]}`}><Button><Download className="size-4" />{FMT_TH[f]}</Button></a>
            <Button variant="ghost" aria-label={`คัดลอก ${i.label} ${FMT_TH[f]}`} onClick={() => onCopy(i.id, f)}><ClipboardCopy className="size-4" /></Button>
          </span>))}</div>
      </>)}
    </Card>
  );
}
