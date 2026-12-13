import { useEffect, useState } from 'react';
import { Check, Crosshair } from 'lucide-react';
import { Button } from './ui';
import { fmtTime, parseTime } from '../utils';

interface Props {
  duration: number;
  fps: number | null;
  savedStart: number | null;
  savedEnd: number | null;
  getCurrentTime: () => number;
  onSave: (start: number | null, end: number | null) => Promise<void>;
}

export function RangeSelector({ duration, fps, savedStart, savedEnd, getCurrentTime, onSave }: Props) {
  const [start, setStart] = useState(savedStart ?? 0);
  const [end, setEnd] = useState(savedEnd ?? duration);
  const [sText, setSText] = useState('');
  const [eText, setEText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { setStart(savedStart ?? 0); setEnd(savedEnd ?? duration); }, [savedStart, savedEnd, duration]);
  useEffect(() => { setSText(fmtTime(start, true)); setEText(fmtTime(end, true)); }, [start, end]);

  const step = fps ? 1 / fps : 0.01;
  const clamp = (v: number) => Math.min(duration, Math.max(0, v));
  const minGap = step;
  const isFull = start <= 0.001 && end >= duration - 0.001;
  const dirty = isFull ? savedStart !== null : savedStart === null || Math.abs(savedStart - start) > 0.001 || Math.abs((savedEnd ?? 0) - end) > 0.001;
  const span = Math.max(0, end - start);

  const setS = (v: number) => { setStart(Math.min(clamp(v), end - minGap)); setMsg(null); };
  const setE = (v: number) => { setEnd(Math.max(clamp(v), start + minGap)); setMsg(null); };
  const commitText = (which: 's' | 'e', text: string) => {
    const v = parseTime(text);
    if (v === null) { setMsg({ ok: false, text: 'รูปแบบเวลาไม่ถูกต้อง ใช้ นาที:วินาที เช่น 01:23.5' }); setSText(fmtTime(start, true)); setEText(fmtTime(end, true)); return; }
    which === 's' ? setS(v) : setE(v);
  };

  async function save() {
    setBusy(true); setMsg(null);
    try {
      await onSave(isFull ? null : start, isFull ? null : end);
      setMsg({ ok: true, text: isFull ? 'ตั้งค่าเป็นวิเคราะห์ทั้งวิดีโอแล้ว' : 'บันทึกช่วงวิเคราะห์แล้ว' });
    } catch (e: any) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  }

  const pct = (v: number) => `${(v / duration) * 100}%`;
  const box = 'min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-center text-sm tabular-nums outline-none focus:border-accent';

  return (
    <div>
      <div className="relative mx-1 my-5 h-6">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-panel2" />
        <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-gradient-to-r from-accent to-electric" style={{ left: pct(start), width: `calc(${pct(end)} - ${pct(start)})` }} />
        <input type="range" className="dual" min={0} max={duration} step={step} value={start} aria-label="จุดเริ่มต้น" onChange={(e) => setS(Number(e.target.value))} />
        <input type="range" className="dual" min={0} max={duration} step={step} value={end} aria-label="จุดสิ้นสุด" onChange={(e) => setE(Number(e.target.value))} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-xs text-muted">เริ่ม</label>
          <input className={box} value={sText} onChange={(e) => setSText(e.target.value)} onBlur={(e) => commitText('s', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} inputMode="decimal" aria-label="เวลาเริ่ม" />
          <button type="button" onClick={() => setS(getCurrentTime())} className="mt-1.5 inline-flex min-h-9 items-center gap-1 text-xs text-violet-300 hover:text-white"><Crosshair className="size-3.5" />ใช้ตำแหน่งที่เล่นอยู่</button>
        </div>
        <div>
          <label className="mb-1 block text-xs text-muted">สิ้นสุด</label>
          <input className={box} value={eText} onChange={(e) => setEText(e.target.value)} onBlur={(e) => commitText('e', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} inputMode="decimal" aria-label="เวลาสิ้นสุด" />
          <button type="button" onClick={() => setE(getCurrentTime())} className="mt-1.5 inline-flex min-h-9 items-center gap-1 text-xs text-violet-300 hover:text-white"><Crosshair className="size-3.5" />ใช้ตำแหน่งที่เล่นอยู่</button>
        </div>
      </div>

      <p className="mt-3 text-sm text-muted">
        ช่วงที่เลือก {fmtTime(span, true)} ({((span / duration) * 100).toFixed(0)}% ของวิดีโอ)
        {fps ? ` · ประมาณ ${Math.round(span * fps).toLocaleString()} เฟรมต้นฉบับ` : ''}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={save} loading={busy} disabled={!dirty}><Check className="size-4" />บันทึกช่วง</Button>
        <Button onClick={() => { setStart(0); setEnd(duration); setMsg(null); }} disabled={isFull}>ทั้งวิดีโอ</Button>
        {msg && <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
