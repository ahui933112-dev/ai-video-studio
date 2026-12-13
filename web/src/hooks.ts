import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Job } from './types';

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const reload = useCallback(async (silent = false) => {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const d = await fnRef.current();
      if (my === seq.current) { setData(d); setError(null); }
    } catch (e: any) {
      if (my === seq.current) setError(e?.message ?? 'เกิดข้อผิดพลาด');
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, deps);
  return { data, setData, error, loading, reload };
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** โพลงานของโปรเจกต์ (ทุก 1 วินาทีเมื่อมีงานกำลังทำ, ทุก 5 วินาทีเมื่อว่าง) และแจ้งเมื่อมีงานเสร็จ */
export function useJobs(projectId: string, onFinished?: (job: Job) => void) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef<Map<string, string>>(new Map());
  const first = useRef(true);
  const cb = useRef(onFinished); cb.current = onFinished;
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const refresh = useCallback(async () => {
    try {
      const list = await api.jobs(projectId);
      setJobs(list); setError(null);
      for (const j of list) {
        const prev = seen.current.get(j.id);
        seen.current.set(j.id, j.status);
        if (!first.current && prev && prev !== j.status && ['done', 'error', 'cancelled'].includes(j.status)) cb.current?.(j);
      }
      first.current = false;
      return list.some((j) => j.status === 'queued' || j.status === 'running');
    } catch (e: any) { setError(e.message); return false; }
  }, [projectId]);

  useEffect(() => {
    let alive = true;
    seen.current = new Map(); first.current = true;
    const tick = async () => {
      const active = await refresh();
      if (alive) timer.current = setTimeout(tick, active ? 1000 : 5000);
    };
    tick();
    return () => { alive = false; clearTimeout(timer.current); };
  }, [refresh]);

  const kick = useCallback(() => { clearTimeout(timer.current); refresh().then((a) => { timer.current = setTimeout(function t() { refresh().then((x) => { timer.current = setTimeout(t, x ? 1000 : 5000); }); }, a ? 1000 : 5000); }); }, [refresh]);
  return { jobs, error, refresh: kick, latest: (kind: string) => jobs.find((j) => j.kind === kind), active: (kind: string) => jobs.find((j) => j.kind === kind && (j.status === 'queued' || j.status === 'running')) };
}
