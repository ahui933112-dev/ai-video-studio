import { useCallback, useEffect, useState } from 'react';
import { Clapperboard, Clipboard, Plus, Trash2, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import type { Project, Scene } from '../types';
import ProjectShell from '../components/ProjectShell';
import { TimeField } from '../components/TimeField';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

const FIELDS: [string, string, number][] = [
  ['description', 'คำอธิบาย', 3], ['characters', 'ตัวละคร', 1], ['objects', 'วัตถุ', 1], ['cameraAngle', 'มุมกล้อง', 1], ['dialogue', 'บทสนทนา', 2], ['audio', 'เสียง', 2],
];

export default function Storyboard() {
  return (
    <ProjectShell title="Storyboard" subtitle="ภาพรวมทุก Scene เรียงตามเวลา — แก้ไขข้อความได้ทันที (ลำดับ Scene กำหนดโดยเวลาในวิดีโอ ใช้แบ่ง/รวมเพื่อปรับโครงสร้าง)">
      {(p) => <Board project={p} />}
    </ProjectShell>
  );
}

function Board({ project }: { project: Project }) {
  const pid = project.id;
  const total = project.video!.duration;
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opErr, setOpErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [del, setDel] = useState<Scene | null>(null);
  const [splitAt, setSplitAt] = useState(0);
  const load = useCallback(async () => { try { setScenes(await api.scenes(pid)); setError(null); } catch (e: any) { setError(e.message); } }, [pid]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<Scene[]>) => { setOpErr(null); try { setScenes(await fn()); } catch (e: any) { setOpErr(e.message); } };

  function asText() {
    return (scenes ?? []).map((s) => [`Scene ${s.idx + 1} [${fmtTime(s.start, true)} – ${fmtTime(s.end, true)}]`, ...FIELDS.map(([k, l]) => (s.data[k] ? `${l}: ${s.data[k]}` : '')).filter(Boolean)].join('\n')).join('\n\n');
  }
  async function copy() { try { await navigator.clipboard.writeText(asText()); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setOpErr('คัดลอกไม่ได้ในเบราว์เซอร์นี้'); } }

  if (!scenes) return error ? <ErrorState message={error} onRetry={load} /> : <Skeleton className="h-64" />;
  if (!scenes.length) return <EmptyState icon={Clapperboard} title="ยังไม่มี Scene" text="ตรวจจับ Scene ที่หน้า Scene Analyzer ก่อน แล้ว Storyboard จะสร้างจากข้อมูลนั้น" action={<Link to={`/projects/${pid}/scenes`}><Button variant="primary">ไปที่ Scene Analyzer</Button></Link>} />;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <div className="mr-auto text-sm text-muted">{scenes.length} Scene · ความยาวรวม {fmtTime(total)}</div>
          <div className="w-32"><TimeField label="เวลาที่จะแบ่ง Scene" value={splitAt} max={total} onCommit={setSplitAt} /></div>
          <Button onClick={() => run(() => api.splitScene(pid, splitAt))}><Plus className="size-4" />เพิ่ม Scene (แบ่ง ณ เวลานี้)</Button>
          <Button onClick={copy}><Clipboard className="size-4" />{copied ? 'คัดลอกแล้ว' : 'คัดลอกเป็นข้อความ'}</Button>
          <Link to={`/projects/${pid}/prompts`}><Button variant="primary"><Wand2 className="size-4" />สร้าง Prompt จาก Storyboard</Button></Link>
        </div>
        {opErr && <p role="alert" className="mt-2 text-sm text-red-300">{opErr}</p>}
      </Card>

      <ul className="grid gap-4 md:grid-cols-2">
        {scenes.map((s) => (
          <li key={s.id} data-testid="board-scene" className="overflow-hidden rounded-2xl border border-line bg-panel">
            <div className="relative">
              <img src={api.sceneThumb(pid, s.id, `?v=${encodeURIComponent(String(s.start))}`)} alt={`ภาพตัวอย่าง Scene ${s.idx + 1}`} loading="lazy" className="aspect-video w-full bg-panel2 object-cover" />
              <div className="absolute left-2 top-2 flex gap-1.5"><Badge tone="accent">Scene {s.idx + 1}</Badge>{s.data.ai ? <Badge>AI</Badge> : null}</div>
              <div className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs tabular-nums">{fmtTime(s.start)}–{fmtTime(s.end)} ({s.duration.toFixed(1)}s)</div>
            </div>
            <div className="space-y-2 p-3">
              {FIELDS.map(([k, l, rows]) => <BoardField key={k} label={`${l} (Scene ${s.idx + 1})`} short={l} rows={rows} value={String(s.data[k] ?? '')} onCommit={(v) => run(() => api.patchScene(pid, s.id, { data: { [k]: v } }))} />)}
              <div className="flex items-center justify-between pt-1">
                <Link to={`/projects/${pid}/scenes#scene-${s.id}`} className="text-xs text-muted underline hover:text-white">รายละเอียดทั้งหมด</Link>
                <Button variant="danger" onClick={() => setDel(s)} disabled={scenes.length < 2} title={scenes.length < 2 ? 'ต้องมีอย่างน้อย 1 Scene' : ''}><Trash2 className="size-4" />ลบ</Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!del} danger title={`ลบ Scene ${del ? del.idx + 1 : ''}?`} text="ช่วงเวลาของ Scene นี้จะถูกรวมเข้ากับ Scene ข้างเคียง (ไม่ได้ลบวิดีโอ)" confirmLabel="ลบ Scene"
        onConfirm={() => { const d = del!; setDel(null); run(() => api.deleteScene(pid, d.id)); }} onCancel={() => setDel(null)} />
    </div>
  );
}

function BoardField({ label, short, rows, value, onCommit }: { label: string; short: string; rows: number; value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="block text-xs text-muted">{short}
      <textarea aria-label={label} rows={rows} value={v} maxLength={4000} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onCommit(v)}
        className="mt-0.5 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent" />
    </label>
  );
}
