import { useEffect, useState } from 'react';
import { AlertTriangle, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import type { AiSettings, AnalysisPreview, Job, NeedsApproval, Provider } from '../types';
import { useDebounced } from '../hooks';
import { Badge, Button } from './ui';

interface Props {
  open: boolean; onClose: () => void; projectId: string; kind: 'frames' | 'scenes'; title: string;
  /** frames: { frameIdxs } | { all: true }; scenes: { sceneIds } | {} */
  selection: Record<string, unknown>;
  onStarted: (job: Job) => void;
}

const tierLabel = { local: 'ในเครื่อง', free: 'Free tier', paid: 'มีค่าใช้จ่าย' } as const;

export function AiRunDialog({ open, onClose, projectId, kind, title, selection, onStarted }: Props) {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [providerId, setProviderId] = useState('');
  const [quality, setQuality] = useState<'low' | 'standard' | 'high'>('standard');
  const [economy, setEconomy] = useState(true);
  const [fps, setFps] = useState(3);
  const [force, setForce] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<AnalysisPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<NeedsApproval[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null); setApproval(null); setPreview(null);
    Promise.all([api.providers(), api.aiSettings()]).then(([p, s]) => {
      setProviders(p.providers); setSettings(s); setQuality(s.quality); setEconomy(s.economyMode); setFps(s.economyMode ? 2 : 3);
    }).catch((e) => setErr(e.message));
  }, [open]);

  const body = () => ({
    ...selection, providerId: providerId || null, quality, approvedProviders: approval ? [] : [],
    ...(kind === 'frames' ? { economy, force } : { framesPerScene: fps, overwriteEdited: overwrite }),
  });
  const dBody = useDebounced(body(), 300);
  const key = JSON.stringify(dBody);
  useEffect(() => {
    if (!open || !settings) return;
    const d = dBody as Record<string, unknown>;
    if (kind === 'frames' && !d.all && !(Array.isArray(d.frameIdxs) && d.frameIdxs.length)) return; // ยังไม่มีเฟรมที่เลือก (ค่า debounce เก่า)
    let live = true;
    api.analyzePreview(projectId, kind, dBody).then((r) => { if (live) { setPreview(r); setErr(null); } }).catch((e) => { if (live) { setPreview(null); setErr(e.message); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, settings, key, projectId, kind]);

  async function start(approved: string[] = []) {
    setBusy(true); setErr(null);
    try { const job = await api.analyze(projectId, kind, { ...body(), approvedProviders: approved }); setApproval(null); onStarted(job); onClose(); }
    catch (e: any) {
      if (e instanceof ApiError && e.body?.code === 'needs_approval') setApproval(e.body.needsApproval as NeedsApproval[]);
      else setErr(e.message);
    } finally { setBusy(false); }
  }

  if (!open) return null;
  const field = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent';
  const none = providers && providers.filter((p) => p.enabled).length === 0;
  const plan = preview?.plan;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/70 sm:place-items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="fade-up max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-line bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="size-4 text-accent" />{title}</h2>
          <button aria-label="ปิด" onClick={onClose} className="grid size-10 place-items-center rounded-lg text-muted hover:text-white"><X className="size-4" /></button>
        </div>

        {none && (
          <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">
            ยังไม่มี Provider ที่เปิดใช้งาน — <Link className="underline" to="/settings">ตั้งค่าที่ API Settings</Link> (ใช้ Ollama ในเครื่องหรือ API ที่มี Free tier ได้)
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted sm:col-span-2">Provider
            <select className={field} value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              <option value="">อัตโนมัติ (ตามลำดับความสำคัญ ไม่รวมบริการเสียเงินที่ยังไม่อนุมัติ)</option>
              {providers?.filter((p) => p.enabled).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model} · {tierLabel[p.tier]}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">คุณภาพภาพที่ส่ง
            <select className={field} value={quality} onChange={(e) => setQuality(e.target.value as any)}>
              <option value="low">ประหยัด (≤512px)</option><option value="standard">มาตรฐาน (≤768px)</option><option value="high">สูง (≤1280px)</option>
            </select>
          </label>
          {kind === 'scenes' ? (
            <label className="text-xs text-muted">เฟรมต่อ Scene (1–6)
              <input className={field} type="number" min={1} max={6} value={fps} onChange={(e) => setFps(Math.max(1, Math.min(6, Number(e.target.value) || 1)))} />
            </label>
          ) : (
            <label className="flex min-h-11 items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={economy} onChange={(e) => setEconomy(e.target.checked)} />โหมดประหยัด (ข้ามเฟรมที่เกือบเหมือนกัน)</label>
          )}
          {kind === 'frames' ? (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-violet-500" checked={force} onChange={(e) => setForce(e.target.checked)} />วิเคราะห์ซ้ำเฟรมที่เคยวิเคราะห์แล้ว (ผลที่อยู่ใน cache จะไม่เรียก API ซ้ำ)</label>
          ) : (
            <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-violet-500" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />เขียนทับข้อความที่ฉันแก้ไขเอง</label>
          )}
        </div>

        <div className="mt-4 rounded-xl bg-panel2/60 p-3 text-sm" aria-live="polite">
          {preview ? (
            <ul className="space-y-1">
              {kind === 'frames' ? (
                <>
                  <li>เลือก <b>{preview.selected}</b> เฟรม · ต้องประมวลผล <b>{preview.toProcess}</b> · เคยวิเคราะห์แล้ว {preview.alreadyAnalyzed}</li>
                  <li>ภาพที่จะส่งเข้า AI: <b>{preview.images}</b> ภาพ · เรียก API สูงสุด <b>{preview.maxApiCalls}</b> ครั้ง{preview.cachedResponses ? ` (ใช้ cache ${preview.cachedResponses} ภาพ)` : ''}</li>
                  {preview.economyNote && <li className="text-xs text-muted">{preview.economyNote}</li>}
                </>
              ) : (
                <>
                  <li>วิเคราะห์ <b>{preview.scenes}</b> Scene · ส่งภาพ <b>{preview.images}</b> ภาพ · เรียก API สูงสุด <b>{preview.maxApiCalls}</b> ครั้ง</li>
                  <li className="text-xs text-muted">{preview.note}</li>
                </>
              )}
              <li className="flex flex-wrap items-center gap-1.5 pt-1">
                {plan?.primary ? <>ใช้: <b>{plan.primary.name}</b><Badge tone={plan.primary.tier === 'paid' ? 'warn' : 'ok'}>{tierLabel[plan.primary.tier]}</Badge>
                  {plan.primary.quota.dailyLimit !== null && <span className="text-xs text-muted">โควตาวันนี้เหลือ {plan.primary.quota.remainingDay}/{plan.primary.quota.dailyLimit}</span>}
                  {plan.primary.quota.nearLimit && <Badge tone="warn">โควตาใกล้หมด</Badge>}</>
                  : <span className="text-amber-300">ไม่มี Provider ที่ใช้ได้: {plan?.reasons.join('; ') || 'ยังไม่ได้ตั้งค่า'}</span>}
              </li>
              {plan?.primary && plan.primary.quota.remainingDay !== null && preview.maxApiCalls > plan.primary.quota.remainingDay && (
                <li className="text-xs text-amber-300">จำนวนคำขอมากกว่าโควตาที่เหลือ งานจะหยุดเองเมื่อถึงขีดจำกัด{plan.fallbacks.length ? ' หรือสลับไป Provider สำรอง' : ''}</li>
              )}
            </ul>
          ) : err ? null : <span className="text-muted">กำลังคำนวณ…</span>}
        </div>

        {err && <p role="alert" className="mt-3 text-sm text-red-300">{err}</p>}
        <p className="mt-3 text-[11px] text-muted">ผลลัพธ์จาก AI เป็นคำอธิบายจากภาพ อาจผิดพลาด ฟิลด์ที่ AI เดาจะถูกแสดงป้าย “AI คาดการณ์” แยกจากสิ่งที่มองเห็นจริง</p>

        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onClose}>ยกเลิก</Button>
          <Button variant="primary" onClick={() => start([])} loading={busy} disabled={!preview || !!none}><Sparkles className="size-4" />เริ่มวิเคราะห์</Button>
        </div>

        {approval && (
          <div role="alertdialog" className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <div className="flex items-start gap-2 text-sm text-amber-100"><AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>งานนี้ต้องใช้บริการที่ <b>อาจมีค่าใช้จ่าย</b>: {approval.map((a) => `${a.name} (${a.model})`).join(', ')}
                <div className="mt-1 text-xs text-amber-200/80">ประมาณสูงสุด {preview?.maxApiCalls ?? '?'} คำขอ ระบบจะไม่เรียกบริการนี้หากคุณไม่อนุมัติ และการอนุมัติมีผลเฉพาะงานนี้เท่านั้น</div></div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button onClick={() => setApproval(null)}>ไม่อนุมัติ</Button>
              <Button variant="primary" loading={busy} onClick={() => start(approval.map((a) => a.id))}>อนุมัติสำหรับงานนี้</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
