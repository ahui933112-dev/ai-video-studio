import { useEffect, useState } from 'react';
import { fmtTime, parseTime } from '../utils';

/** ช่องกรอกเวลารูปแบบ นาที:วินาที.ทศนิยม — ตรวจรูปแบบเมื่อออกจากช่อง */
export function TimeField({ value, onCommit, label, max, className = '' }: { value: number; onCommit: (v: number) => void; label: string; max?: number; className?: string }) {
  const [text, setText] = useState(fmtTime(value, true));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(fmtTime(value, true)); setBad(false); }, [value]);
  const commit = () => {
    const v = parseTime(text);
    if (v === null || (max !== undefined && v > max)) { setBad(true); setText(fmtTime(value, true)); return; }
    setBad(false);
    if (Math.abs(v - value) > 0.0005) onCommit(v);
  };
  return (
    <input
      aria-label={label} aria-invalid={bad} inputMode="decimal" value={text}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className={`min-h-11 w-full rounded-xl border bg-panel2 px-3 text-center text-sm tabular-nums outline-none focus:border-accent ${bad ? 'border-red-500' : 'border-line'} ${className}`}
    />
  );
}
