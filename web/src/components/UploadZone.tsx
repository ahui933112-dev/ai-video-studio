import { useRef, useState, type DragEvent } from 'react';
import { UploadCloud, X, RotateCcw } from 'lucide-react';
import { uploadVideo, type UploadHandle } from '../api';
import type { Project } from '../types';
import { fmtBytes, fmtTime } from '../utils';
import { Button, ProgressBar } from './ui';

const EXT = ['.mp4', '.mov', '.webm'];

type State =
  | { kind: 'idle' }
  | { kind: 'uploading'; file: File; loaded: number; total: number; speed: number }
  | { kind: 'processing'; file: File }
  | { kind: 'error'; message: string };

export function UploadZone({ projectId, maxBytes, onDone }: { projectId: string; maxBytes: number; onDone: (p: Project) => void }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const handle = useRef<UploadHandle | null>(null);

  function start(file: File) {
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!EXT.includes(ext)) return setState({ kind: 'error', message: 'รองรับเฉพาะไฟล์ MP4, MOV และ WEBM เท่านั้น' });
    if (file.size === 0) return setState({ kind: 'error', message: 'ไฟล์ว่างเปล่า' });
    if (file.size > maxBytes) return setState({ kind: 'error', message: `ไฟล์ใหญ่เกินกำหนด (${fmtBytes(file.size)} > ${fmtBytes(maxBytes)})` });

    const t0 = performance.now();
    setState({ kind: 'uploading', file, loaded: 0, total: file.size, speed: 0 });
    const h = uploadVideo(
      projectId, file,
      (loaded, total) => setState({ kind: 'uploading', file, loaded, total, speed: loaded / Math.max(0.5, (performance.now() - t0) / 1000) }),
      () => setState({ kind: 'processing', file }),
    );
    handle.current = h;
    h.promise.then(onDone).catch((e) => {
      setState(e.status === -1 ? { kind: 'idle' } : { kind: 'error', message: e.message });
    }).finally(() => { handle.current = null; });
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f && state.kind !== 'uploading' && state.kind !== 'processing') start(f);
  };

  if (state.kind === 'uploading' || state.kind === 'processing') {
    const up = state.kind === 'uploading';
    const pct = up ? (state.loaded / state.total) * 100 : 100;
    const eta = up && state.speed > 0 ? (state.total - state.loaded) / state.speed : 0;
    return (
      <div className="rounded-2xl border border-line bg-panel p-5" aria-live="polite">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-medium">{state.file.name}</div>
            <div className="text-xs text-muted">
              {up ? `${fmtBytes(state.loaded)} / ${fmtBytes(state.total)} · ${fmtBytes(state.speed)}/s · เหลือประมาณ ${fmtTime(eta)}`
                  : 'อัปโหลดเสร็จแล้ว กำลังตรวจสอบไฟล์และอ่านข้อมูลวิดีโอบนเซิร์ฟเวอร์…'}
            </div>
          </div>
          {up && <Button variant="danger" onClick={() => handle.current?.abort()}><X className="size-4" />ยกเลิก</Button>}
        </div>
        <ProgressBar value={pct} indeterminate={!up} />
        <div className="mt-2 text-right text-xs tabular-nums text-muted">{up ? `${pct.toFixed(0)}%` : 'กำลังประมวลผล'}</div>
      </div>
    );
  }

  return (
    <div>
      <div
        role="button" tabIndex={0} aria-label="เลือกไฟล์วิดีโอหรือลากมาวาง"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={`flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition focus-visible:outline-2 focus-visible:outline-accent ${
          drag ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-accent/60'}`}
      >
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent/30 to-electric/30 text-violet-200"><UploadCloud className="size-7" /></div>
        <div className="font-medium">ลากวิดีโอมาวาง หรือแตะเพื่อเลือกไฟล์</div>
        <div className="mt-1 text-sm text-muted">MP4 · MOV · WEBM · สูงสุด {fmtBytes(maxBytes)} · รองรับแนวตั้ง แนวนอน และสี่เหลี่ยม</div>
        <input ref={input} type="file" hidden accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) start(f); }} />
      </div>
      {state.kind === 'error' && (
        <div role="alert" className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-200">
          <span className="break-words">{state.message}</span>
          <Button onClick={() => setState({ kind: 'idle' })} aria-label="ปิดข้อความ"><RotateCcw className="size-4" />ลองใหม่</Button>
        </div>
      )}
    </div>
  );
}
