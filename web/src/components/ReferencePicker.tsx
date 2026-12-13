import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Entity, FramesPage } from '../types';
import { Button } from './ui';
import { fmtTime } from '../utils';

type Crop = { x: number; y: number; w: number; h: number };
const LIMIT = 12;

/** เลือกเฟรมต้นฉบับของวิดีโอ + ลากครอปบริเวณที่ต้องการ เป็นภาพอ้างอิงของตัวละคร/วัตถุ (ไม่ใช่ภาพที่ AI สร้าง) */
export function ReferencePicker({ pid, entity, kind, onClose, onSaved }: { pid: string; entity: Entity; kind: 'characters' | 'objects'; onClose: () => void; onSaved: (e: Entity) => void }) {
  const first = entity.appearances.find((a) => a.start != null)?.start ?? undefined;
  const [page, setPage] = useState<FramesPage | null>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const [sel, setSel] = useState<number | null>(entity.data.reference?.frameIdx ?? null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    api.frames(pid, offset === null ? { limit: LIMIT, near: first } : { limit: LIMIT, offset }).then((p) => { if (live) { setPage(p); if (offset === null) setOffset(p.offset); } }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [pid, offset, first]);

  const pt = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: React.PointerEvent) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = pt(e); setCrop(null); };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = pt(e), a = drag.current;
    setCrop({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
  };
  const up = () => { drag.current = null; setCrop((c) => (c && (c.w < 0.03 || c.h < 0.03) ? null : c)); };

  async function save() {
    if (sel === null) return;
    setBusy(true); setErr(null);
    try { onSaved(await api.setReference(pid, kind, entity.id, { frameIdx: sel, ...(crop ? { crop } : {}) })); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  }
  const off = page?.offset ?? 0;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/80 sm:place-items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`เลือกภาพอ้างอิง ${entity.ref}`} onClick={(e) => e.stopPropagation()}
        className="fade-up max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-line bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-2xl">
        <h2 className="font-semibold">ภาพอ้างอิง {entity.ref} {entity.name}</h2>
        <p className="mb-3 text-xs text-muted">เลือกเฟรมจากวิดีโอต้นฉบับ แล้วลากบนภาพเพื่อครอปเฉพาะตัวละคร/วัตถุ (ไม่ลาก = ใช้ทั้งภาพ)</p>
        {!page ? <p className="text-sm text-muted">กำลังโหลดเฟรม…</p> : page.total === 0 ? <p className="text-sm text-amber-300">ยังไม่มีเฟรม — แยกเฟรมที่หน้า Frame Explorer ก่อน</p> : (
          <>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6" role="listbox" aria-label="เลือกเฟรม">
              {page.frames.map((f) => (
                <button key={f.idx} role="option" aria-selected={sel === f.idx} aria-label={`เฟรม ${f.idx}`} onClick={() => { setSel(f.idx); setCrop(null); }}
                  className={`relative overflow-hidden rounded-lg border-2 ${sel === f.idx ? 'border-accent' : 'border-transparent'}`}>
                  <img src={api.frameThumb(pid, f.idx)} alt="" loading="lazy" className="aspect-video w-full bg-panel2 object-cover" />
                  <span className="absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 text-[10px] tabular-nums">{fmtTime(f.ts)}</span>
                </button>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-muted">
              <Button onClick={() => setOffset(Math.max(0, off - LIMIT))} disabled={off === 0}>ก่อนหน้า</Button>
              <span>{off + 1}–{Math.min(off + LIMIT, page.total)} / {page.total}</span>
              <Button onClick={() => setOffset(off + LIMIT)} disabled={off + LIMIT >= page.total}>ถัดไป</Button>
            </div>
            {sel !== null && (
              <div className="mt-3">
                <div ref={box} data-testid="crop-area" className="relative mx-auto touch-none select-none overflow-hidden rounded-xl bg-black" style={{ maxWidth: 560 }}
                  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
                  <img src={api.frameImage(pid, sel)} alt={`เฟรม ${sel}`} draggable={false} className="pointer-events-none block w-full" />
                  {crop && <div data-testid="crop-box" className="pointer-events-none absolute border-2 border-accent bg-accent/20" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }} />}
                </div>
                <p className="mt-1 text-center text-xs text-muted">{crop ? 'ครอปตามกรอบที่ลาก' : 'ใช้ทั้งภาพ'}{crop && <button className="ml-2 underline" onClick={() => setCrop(null)}>ล้างกรอบ</button>}</p>
              </div>
            )}
          </>
        )}
        {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>ปิด</Button><Button variant="primary" onClick={save} disabled={sel === null} loading={busy}>บันทึกเป็นภาพอ้างอิง</Button></div>
      </div>
    </div>
  );
}
