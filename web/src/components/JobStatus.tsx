import { useState } from 'react';
import { CheckCircle2, XCircle, X } from 'lucide-react';
import { api } from '../api';
import type { Job } from '../types';
import { Button, ProgressBar } from './ui';

export function JobStatus({ job, title, onChanged }: { job: Job | undefined; title: string; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!job) return null;
  const active = job.status === 'queued' || job.status === 'running';
  if (!active && Date.now() - new Date(job.finishedAt ?? job.createdAt).getTime() > 6 * 3600_000) return null;
  return (
    <div className="rounded-xl border border-line bg-panel2/60 p-3" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <div className="flex items-center gap-2 font-medium">
            {job.status === 'done' && <CheckCircle2 className="size-4 text-emerald-400" />}
            {(job.status === 'error' || job.status === 'cancelled') && <XCircle className="size-4 text-red-400" />}
            {title}
          </div>
          <div className="mt-0.5 break-words text-xs text-muted">
            {job.status === 'queued' ? 'รอคิว (Worker กำลังประมวลผลงานอื่นอยู่)' : job.status === 'error' ? job.error : job.message}
          </div>
          {active && job.timeLimitSec ? <div className="mt-0.5 text-[11px] text-muted">เพดานเวลาของงานนี้: {fmtLimit(job.timeLimitSec)} ({job.limitTier === 'extreme' ? 'ยากมาก/คลิปยาว' : job.limitTier === 'hard' ? 'ยาก' : 'ปกติ'})</div> : null}
        </div>
        {active && (
          <Button variant="danger" loading={busy} onClick={async () => { setBusy(true); try { await api.cancelJob(job.id); onChanged?.(); } finally { setBusy(false); } }}>
            <X className="size-4" />ยกเลิก
          </Button>
        )}
      </div>
      {active && <div className="mt-2"><ProgressBar value={job.progress} indeterminate={job.status === 'queued'} /></div>}
    </div>
  );
}

function fmtLimit(sec: number) { return sec >= 3600 ? `${+(sec / 3600).toFixed(1)} ชั่วโมง` : `${Math.round(sec / 60)} นาที`; }
