import { useState } from 'react';
import { CheckCircle2, CircleAlert, Plus, RefreshCw, Trash2, Pencil, Zap } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useAsync } from '../hooks';
import type { AiSettings, Provider, ProviderInput, TestResult, Tier } from '../types';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, PageHeader, ProgressBar, Skeleton } from '../components/ui';
import { fmtDate } from '../utils';

const PRESETS: { key: string; label: string; kind: Provider['kind']; url: string; tier: Tier; model: string; hint: string }[] = [
  { key: 'ollama', label: 'Ollama (ในเครื่อง · Mode A)', kind: 'ollama', url: 'http://localhost:11434', tier: 'local', model: '', hint: 'ต้องติดตั้ง Ollama และโหลดโมเดลที่รองรับภาพ (เช่น llava, llama3.2-vision, qwen2.5vl, minicpm-v) บนเครื่องเดียวกับ Backend' },
  { key: 'gemini', label: 'Google Gemini (API · Mode B)', kind: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta', tier: 'free', model: '', hint: 'ใส่ API key จาก Google AI Studio แล้วกด “ดึงรายชื่อโมเดล” เพื่อเลือกโมเดลที่รองรับภาพ' },
  { key: 'groq', label: 'Groq (OpenAI-compatible · Mode B)', kind: 'openai_compat', url: 'https://api.groq.com/openai/v1', tier: 'free', model: '', hint: 'เลือกโมเดลที่รองรับภาพจากรายชื่อที่ดึงมา' },
  { key: 'openrouter', label: 'OpenRouter (OpenAI-compatible · Mode B)', kind: 'openai_compat', url: 'https://openrouter.ai/api/v1', tier: 'free', model: '', hint: 'โมเดลบางตัวเป็น “:free” ตรวจเงื่อนไขกับ OpenRouter โดยตรง' },
  { key: 'custom', label: 'กำหนดเอง (OpenAI-compatible · Mode C)', kind: 'openai_compat', url: 'https://', tier: 'paid', model: '', hint: 'ใช้ได้กับบริการที่มี endpoint /chat/completions แบบ OpenAI และรองรับ image_url' },
];
const TIER_TH: Record<Tier, string> = { local: 'ในเครื่อง (ไม่มีค่าใช้จ่ายจาก API)', free: 'Free tier (ผู้ใช้ยืนยันเอง)', paid: 'มีค่าใช้จ่าย (ต้องอนุมัติทุกงาน)' };

export default function Settings() {
  const prov = useAsync(api.providers);
  const usage = useAsync(api.usage);
  const settings = useAsync(api.aiSettings);
  const [editing, setEditing] = useState<{ p?: Provider; preset?: (typeof PRESETS)[number] } | null>(null);
  const [del, setDel] = useState<Provider | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult & { busy?: boolean }>>({});
  const [err, setErr] = useState<string | null>(null);

  const refresh = () => { prov.reload(true); usage.reload(true); };
  async function test(p: Provider, generate = false) {
    setTests((t) => ({ ...t, [p.id]: { ...(t[p.id] ?? { ok: false, message: '', latencyMs: 0, modelFound: null, usedQuota: false }), busy: true } }));
    try { const r = await api.testProvider(p.id, generate); setTests((t) => ({ ...t, [p.id]: r.test })); }
    catch (e: any) { setTests((t) => ({ ...t, [p.id]: { ok: false, message: e.message, latencyMs: 0, modelFound: null, usedQuota: false } })); }
    refresh();
  }
  async function patch(p: Provider, b: Partial<ProviderInput>) { try { await api.updateProvider(p.id, b); refresh(); } catch (e: any) { setErr(e.message); } }

  return (
    <div className="fade-up space-y-6">
      <PageHeader title="API Settings" subtitle="เลือกวิธีใช้ AI วิเคราะห์ภาพ: ในเครื่อง (Ollama), API ที่มี Free tier หรือ Provider ที่กำหนดเอง"
        actions={<Button variant="primary" onClick={() => setEditing({})}><Plus className="size-4" />เพิ่ม Provider</Button>} />

      <Card>
        <h2 className="mb-2 font-medium">หลักการทำงาน</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li><b className="text-slate-200">Mode A (ฟรี/ในเครื่อง):</b> ใช้ Ollama + โมเดลภาพ ไม่ต้องมี API key แต่ต้องใช้เครื่องที่มีทรัพยากรพอ</li>
          <li><b className="text-slate-200">Mode B (Free API):</b> ผู้ให้บริการที่มี Free tier — เงื่อนไขและโควตาเปลี่ยนได้ ระบบไม่รับรองว่าฟรีตลอดไป โปรดตรวจกับผู้ให้บริการ และตั้งโควตาของคุณเองไว้ด้านล่าง</li>
          <li><b className="text-slate-200">Mode C (Custom):</b> เพิ่มผู้ให้บริการใดก็ได้ที่เข้ากันได้กับ OpenAI พร้อมลำดับสำรอง (Fallback)</li>
          <li>ระบบ <b className="text-slate-200">ไม่เรียกบริการที่มีค่าใช้จ่ายโดยอัตโนมัติ</b> ต้องกดอนุมัติเป็นรายงาน และจะหยุดเมื่อถึงโควตาที่ตั้งไว้</li>
          <li>API key เก็บเข้ารหัสฝั่ง Backend เท่านั้น ไม่ถูกส่งกลับมาที่เบราว์เซอร์</li>
        </ul>
      </Card>

      {err && <p role="alert" className="text-sm text-red-300">{err}</p>}
      {prov.loading ? <Skeleton className="h-40" /> : prov.error ? <ErrorState message={prov.error} onRetry={prov.reload} /> :
        prov.data!.providers.length === 0 ? (
          <EmptyState icon={Zap} title="ยังไม่มี Provider" text="เพิ่ม Provider อย่างน้อย 1 ราย เพื่อใช้วิเคราะห์เฟรมและ Scene ด้วย AI"
            action={<Button variant="primary" onClick={() => setEditing({})}>เพิ่ม Provider</Button>} />
        ) : (
          <ul className="space-y-3">
            {prov.data!.providers.map((p) => {
              const t = tests[p.id];
              const okNow = t ? t.ok : p.lastTestOk;
              const msg = t ? t.message : p.lastTestMsg;
              return (
                <li key={p.id} className={`rounded-2xl border bg-panel p-4 ${p.enabled ? 'border-line' : 'border-line opacity-60'}`}>
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.name}</span>
                        <Badge tone={p.tier === 'paid' ? 'warn' : p.tier === 'local' ? 'accent' : 'ok'}>{p.tier === 'paid' ? 'มีค่าใช้จ่าย' : p.tier === 'local' ? 'ในเครื่อง' : 'Free tier'}</Badge>
                        <Badge>{p.kind}</Badge>
                        {p.enabled ? null : <Badge tone="bad">ปิดอยู่</Badge>}
                      </div>
                      <div className="mt-1 break-all text-xs text-muted">{p.model}{p.audioModel ? ` · ถอดเสียง: ${p.audioModel}` : ''} · {p.baseUrl}{p.hasKey && ` · key ••••${p.keyLast4}`} · ลำดับ {p.priority}</div>
                    </div>
                    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-500" checked={p.enabled} onChange={(e) => patch(p, { enabled: e.target.checked })} />เปิดใช้</label>
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex justify-between text-xs text-muted"><span>ใช้วันนี้ (24 ชม. ล่าสุด)</span><span>{p.quota.usedDay}{p.quota.dailyLimit ? ` / ${p.quota.dailyLimit}` : ' (ไม่จำกัด)'}</span></div>
                      {p.quota.dailyLimit ? <ProgressBar value={(p.quota.usedDay / p.quota.dailyLimit) * 100} /> : <div className="h-2 rounded-full bg-panel2" />}
                      {p.quota.reached && <p className="mt-1 text-xs text-red-300">ถึงโควตาที่ตั้งไว้แล้ว — จะไม่ถูกเรียกใช้</p>}
                      {p.quota.nearLimit && <p className="mt-1 text-xs text-amber-300">โควตาใกล้หมด (≥80%)</p>}
                    </div>
                    <div className="text-xs text-muted">
                      {p.minuteLimit ? <div>จำกัด {p.minuteLimit} คำขอ/นาที (ระบบจะรอให้เอง)</div> : null}
                      {p.rateInfo?.remainingRequests != null && <div>ผู้ให้บริการแจ้งว่าเหลือ {p.rateInfo.remainingRequests} คำขอ ({fmtDate(p.rateInfo.at)})</div>}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <Button onClick={() => test(p)} loading={t?.busy}><RefreshCw className="size-4" />ทดสอบการเชื่อมต่อ</Button>
                    <Button onClick={() => test(p, true)} disabled={t?.busy} title="ยิงคำขอจริง 1 ครั้ง (นับโควตา)">ทดสอบเรียกโมเดล</Button>
                    <Button onClick={() => setEditing({ p })}><Pencil className="size-4" />แก้ไข</Button>
                    <Button variant="danger" onClick={() => setDel(p)}><Trash2 className="size-4" />ลบ</Button>
                  </div>
                  {msg && (
                    <p className={`mt-2 flex items-start gap-1.5 break-words text-sm ${okNow ? 'text-emerald-300' : 'text-red-300'}`} role="status">
                      {okNow ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" />}<span>{msg}{t ? ` (${t.latencyMs} ms)` : p.lastTestAt ? ` · ทดสอบ ${fmtDate(p.lastTestAt)}` : ''}</span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

      <GlobalSettings settings={settings} />

      <Card>
        <div className="mb-3 flex items-center justify-between"><h2 className="font-medium">การใช้งานและค่าใช้จ่าย</h2><Button variant="ghost" onClick={() => usage.reload(true)}><RefreshCw className="size-4" /></Button></div>
        {usage.loading ? <Skeleton className="h-32" /> : usage.error ? <ErrorState message={usage.error} onRetry={usage.reload} /> : (
          <>
            <p className="mb-3 text-xs text-muted">ผลที่ดึงจาก cache {usage.data!.cache.hits} ครั้ง (ไม่เสียโควตา) · cache เก็บอยู่ {usage.data!.cache.entries} รายการ</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-1.5">Provider</th><th>เรียก</th><th>ล้มเหลว</th><th>Tokens (เข้า/ออก)</th><th>ประมาณค่าใช้จ่าย</th></tr></thead>
              <tbody>{usage.data!.summary.map((s) => (
                <tr key={s.providerId} className="border-t border-line"><td className="py-2">{s.name}</td><td>{s.totalCalls}</td><td>{s.failedCalls}</td>
                  <td className="tabular-nums">{s.inputTokens.toLocaleString()} / {s.outputTokens.toLocaleString()}</td>
                  <td>{s.estimatedCostUsd === null ? <span className="text-muted">ไม่ได้ตั้งราคา</span> : `$${s.estimatedCostUsd.toFixed(4)}`}</td></tr>))}</tbody>
            </table></div>
            <h3 className="mb-2 mt-5 text-sm font-medium">ประวัติการเรียก (ล่าสุด)</h3>
            {usage.data!.history.length === 0 ? <p className="text-sm text-muted">ยังไม่มีการเรียกใช้</p> : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto text-xs">
                {usage.data!.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <Badge tone={h.cached ? 'accent' : h.ok ? 'ok' : 'bad'}>{h.cached ? 'cache' : h.ok ? 'สำเร็จ' : 'ล้มเหลว'}</Badge>
                    <span>{h.purpose}</span><span className="text-muted">{h.providerName} · {h.model}</span>
                    {h.inputTokens != null && <span className="text-muted">{h.inputTokens}/{h.outputTokens} tok</span>}
                    <span className="ml-auto text-muted">{fmtDate(h.createdAt)}</span>
                    {h.error && <span className="w-full break-words text-red-300">{h.error}</span>}
                  </li>))}
              </ul>
            )}
          </>
        )}
      </Card>

      <AccountSection />

      {editing && <ProviderForm key={editing.p?.id ?? editing.preset?.key ?? 'new'} initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      <ConfirmDialog open={!!del} danger title="ลบ Provider นี้?" text={`"${del?.name}" และ API key ที่เก็บไว้จะถูกลบ ประวัติการใช้งานยังอยู่`} confirmLabel="ลบ"
        onConfirm={async () => { const d = del!; setDel(null); try { await api.deleteProvider(d.id); refresh(); } catch (e: any) { setErr(e.message); } }} onCancel={() => setDel(null)} />
    </div>
  );
}

function GlobalSettings({ settings }: { settings: ReturnType<typeof useAsync<AiSettings>> }) {
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(b: Partial<AiSettings>) {
    try { settings.setData(await api.saveAiSettings(b)); setSaved(true); setErr(null); setTimeout(() => setSaved(false), 1500); } catch (e: any) { setErr(e.message); }
  }
  const s = settings.data;
  const field = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent';
  return (
    <Card>
      <div className="mb-3 flex items-center gap-3"><h2 className="font-medium">ควบคุมค่าใช้จ่าย / ทรัพยากร</h2>{saved && <span role="status" className="text-xs text-emerald-300">บันทึกแล้ว</span>}</div>
      {settings.loading ? <Skeleton className="h-24" /> : settings.error || !s ? <ErrorState message={settings.error ?? 'โหลดไม่ได้'} onRetry={settings.reload} /> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-violet-500" checked={s.economyMode} onChange={(e) => save({ economyMode: e.target.checked })} />โหมดประหยัดทรัพยากร (ข้ามเฟรมที่เกือบเหมือนกัน, ส่งเฟรมต่อ Scene น้อยลง)</label>
          <label className="text-xs text-muted">คุณภาพภาพเริ่มต้น<select className={field} value={s.quality} onChange={(e) => save({ quality: e.target.value as any })}><option value="low">ประหยัด (≤512px)</option><option value="standard">มาตรฐาน (≤768px)</option><option value="high">สูง (≤1280px)</option></select></label>
          <label className="text-xs text-muted">ภาษาของผลวิเคราะห์<select className={field} value={s.language} onChange={(e) => save({ language: e.target.value as any })}><option value="en">English (แนะนำสำหรับ Prompt วิดีโอ)</option><option value="th">ไทย</option></select></label>
          <NumField label="จำนวนเฟรมสูงสุดต่อการรัน" value={s.maxFramesPerRun} max={5000} onSave={(v) => save({ maxFramesPerRun: v })} />
          <NumField label="จำนวนคำขอ API สูงสุดต่อการรัน" value={s.maxRequestsPerRun} max={10000} onSave={(v) => save({ maxRequestsPerRun: v })} />
          <p className="text-xs text-muted sm:col-span-2">ระบบมี cache ผลลัพธ์และป้องกันการเรียกซ้ำอัตโนมัติ และจะหยุดงานเมื่อถึงโควตา/ขีดจำกัดที่ตั้งไว้</p>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-red-300">{err}</p>}
    </Card>
  );
}

function NumField({ label, value, max, onSave }: { label: string; value: number; max: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  return (
    <label className="text-xs text-muted">{label}
      <input className="mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent" type="number" min={1} max={max} value={v}
        onChange={(e) => setV(e.target.value)} onBlur={() => { const n = Math.round(Number(v)); if (n >= 1 && n <= max && n !== value) onSave(n); else setV(String(value)); }} />
    </label>
  );
}

function ProviderForm({ initial, onClose, onSaved }: { initial: { p?: Provider; preset?: (typeof PRESETS)[number] }; onClose: () => void; onSaved: () => void }) {
  const edit = initial.p;
  const [preset, setPreset] = useState(PRESETS.find((x) => x.kind === edit?.kind) ?? PRESETS[0]!);
  const [f, setF] = useState({
    name: edit?.name ?? '', kind: edit?.kind ?? preset.kind, baseUrl: edit?.baseUrl ?? preset.url, apiKey: '', clearKey: false, model: edit?.model ?? '',
    tier: (edit?.tier ?? preset.tier) as Tier, priority: String(edit?.priority ?? 100), dailyLimit: edit?.dailyLimit ? String(edit.dailyLimit) : '', minuteLimit: edit?.minuteLimit ? String(edit.minuteLimit) : '',
    priceIn: edit?.priceIn != null ? String(edit.priceIn) : '', priceOut: edit?.priceOut != null ? String(edit.priceOut) : '', audioModel: edit?.audioModel ?? '',
  });
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = (k: string, v: any) => setF((x) => ({ ...x, [k]: v }));
  const pick = (key: string) => { const pr = PRESETS.find((x) => x.key === key)!; setPreset(pr); setF((x) => ({ ...x, kind: pr.kind, baseUrl: pr.url, tier: pr.tier, name: x.name || pr.label.split(' (')[0]! })); setModels(null); };
  const num = (s: string) => (s.trim() === '' ? null : Number(s));

  async function save() {
    setErr(null);
    if (!f.name.trim() || !f.model.trim()) return setErr('กรุณาระบุชื่อและโมเดล');
    const body: ProviderInput = {
      name: f.name.trim(), kind: f.kind, baseUrl: f.baseUrl.trim(), model: f.model.trim(), tier: f.tier, priority: Number(f.priority) || 100,
      dailyLimit: num(f.dailyLimit), minuteLimit: num(f.minuteLimit), priceIn: num(f.priceIn), priceOut: num(f.priceOut), audioModel: f.audioModel.trim() || null,
      ...(f.clearKey ? { apiKey: null } : f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : {}),
    };
    setBusy(true);
    try { edit ? await api.updateProvider(edit.id, body) : await api.createProvider(body); onSaved(); } catch (e: any) { setErr(e.message); setBusy(false); }
  }
  async function loadModels() {
    setErr(null); setBusy(true);
    try { setModels(await api.previewModels({ kind: f.kind, baseUrl: f.baseUrl.trim(), apiKey: f.apiKey.trim() || null, providerId: edit?.id })); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const field = 'mt-1 min-h-11 w-full rounded-xl border border-line bg-panel2 px-3 text-sm text-white outline-none focus:border-accent';
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/70 sm:place-items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Provider" onClick={(e) => e.stopPropagation()} className="fade-up max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-line bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-2xl">
        <h2 className="mb-3 font-semibold">{edit ? 'แก้ไข Provider' : 'เพิ่ม Provider'}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {!edit && <label className="text-xs text-muted sm:col-span-2">รูปแบบ<select className={field} value={preset.key} onChange={(e) => pick(e.target.value)}>{PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select><span className="mt-1 block">{preset.hint}</span></label>}
          <label className="text-xs text-muted">ชื่อที่แสดง<input className={field} value={f.name} onChange={(e) => up('name', e.target.value)} maxLength={80} /></label>
          <label className="text-xs text-muted">ลำดับความสำคัญ (น้อย = ใช้ก่อน)<input className={field} type="number" value={f.priority} onChange={(e) => up('priority', e.target.value)} /></label>
          <label className="text-xs text-muted sm:col-span-2">Base URL<input className={field} value={f.baseUrl} onChange={(e) => up('baseUrl', e.target.value)} /></label>
          <label className="text-xs text-muted sm:col-span-2">API key {edit?.hasKey && <span>(มีอยู่แล้ว ••••{edit.keyLast4} — เว้นว่างเพื่อใช้ต่อ)</span>}
            <input className={field} type="password" autoComplete="off" value={f.apiKey} onChange={(e) => up('apiKey', e.target.value)} placeholder={f.kind === 'ollama' ? 'ไม่จำเป็นสำหรับ Ollama ในเครื่อง' : ''} /></label>
          {edit?.hasKey && <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2"><input type="checkbox" className="size-4 accent-violet-500" checked={f.clearKey} onChange={(e) => up('clearKey', e.target.checked)} />ลบ API key ที่เก็บไว้</label>}
          <div className="sm:col-span-2">
            <label className="text-xs text-muted">โมเดล (ต้องรองรับภาพ)
              <div className="flex gap-2"><input className={field} list="models" value={f.model} onChange={(e) => up('model', e.target.value)} placeholder="พิมพ์ชื่อ หรือกด “ดึงรายชื่อโมเดล”" />
                <Button onClick={loadModels} loading={busy} className="mt-1 shrink-0">ดึงรายชื่อโมเดล</Button></div>
              <datalist id="models">{models?.map((m) => <option key={m} value={m} />)}</datalist></label>
            {models && <p className="mt-1 text-xs text-muted">พบ {models.length} โมเดล — ระบบไม่รู้ว่าโมเดลไหนรองรับภาพ โปรดตรวจสอบกับผู้ให้บริการ</p>}
          </div>
          <label className="text-xs text-muted sm:col-span-2">ประเภทค่าใช้จ่าย
            <select className={field} value={f.tier} onChange={(e) => up('tier', e.target.value)}>{(['local', 'free', 'paid'] as Tier[]).map((t) => <option key={t} value={t}>{TIER_TH[t]}</option>)}</select>
            {f.tier === 'free' && <span className="mt-1 block text-amber-300">ระบบไม่สามารถตรวจสอบได้ว่าบัญชีของคุณเป็น Free tier จริงหรือไม่ และเงื่อนไขอาจเปลี่ยน โปรดตั้งโควตาด้านล่างให้ตรงกับที่ผู้ให้บริการกำหนด</span>}
          </label>
          <label className="text-xs text-muted">โควตาสูงสุดต่อวัน (คำขอ) — ว่าง = ไม่จำกัด<input className={field} type="number" min={1} value={f.dailyLimit} onChange={(e) => up('dailyLimit', e.target.value)} /></label>
          <label className="text-xs text-muted">สูงสุดต่อนาที (คำขอ)<input className={field} type="number" min={1} value={f.minuteLimit} onChange={(e) => up('minuteLimit', e.target.value)} /></label>
          {f.kind === 'openai_compat' && <label className="text-xs text-muted sm:col-span-2">โมเดลถอดเสียง (ไม่บังคับ) — ใช้กับ Audio Analyzer แบบ API เช่น whisper-1, whisper-large-v3<input className={field} value={f.audioModel} onChange={(e) => up('audioModel', e.target.value)} maxLength={120} placeholder="เว้นว่าง = ไม่ใช้ Provider นี้ถอดเสียง" /></label>}
          <label className="text-xs text-muted">ราคา input (USD / 1M tokens) — ไม่บังคับ<input className={field} type="number" min={0} step="any" value={f.priceIn} onChange={(e) => up('priceIn', e.target.value)} /></label>
          <label className="text-xs text-muted">ราคา output (USD / 1M tokens)<input className={field} type="number" min={0} step="any" value={f.priceOut} onChange={(e) => up('priceOut', e.target.value)} /></label>
        </div>
        {err && <p role="alert" className="mt-3 break-words text-sm text-red-300">{err}</p>}
        <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>ปิด</Button><Button variant="primary" onClick={save} loading={busy}>บันทึก</Button></div>
      </div>
    </div>
  );
}

function AccountSection() {
  const { authRequired, user } = useAuth();
  const [cur, setCur] = useState(''); const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [busy, setBusy] = useState(false);
  const [delOpen, setDelOpen] = useState(false); const [delPw, setDelPw] = useState(''); const [delErr, setDelErr] = useState<string | null>(null); const [delBusy, setDelBusy] = useState(false);
  if (!authRequired || !user) return null;
  const input = 'mt-1.5 block w-full min-h-11 rounded-xl border border-line bg-panel2 px-3 text-base text-white focus-visible:outline-2 focus-visible:outline-accent';

  async function change(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api.changePassword(cur, next); setCur(''); setNext(''); setMsg({ ok: true, text: 'เปลี่ยนรหัสผ่านแล้ว อุปกรณ์อื่นถูกออกจากระบบ' }); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }
  async function remove(e: React.FormEvent) {
    e.preventDefault(); setDelBusy(true); setDelErr(null);
    try { await api.deleteAccount(delPw); window.location.assign('/'); }
    catch (e: any) { setDelErr(e.message); setDelBusy(false); }
  }
  return (
    <Card>
      <h2 className="mb-1 font-medium">บัญชี</h2>
      <p className="mb-4 text-sm text-muted">{user.email}</p>
      <form onSubmit={change} className="grid gap-3 sm:max-w-sm">
        <h3 className="text-sm font-medium">เปลี่ยนรหัสผ่าน</h3>
        <label className="text-sm">รหัสผ่านปัจจุบัน<input className={input} type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></label>
        <label className="text-sm">รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)<input className={input} type="password" autoComplete="new-password" minLength={8} required value={next} onChange={(e) => setNext(e.target.value)} /></label>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
        <Button type="submit" loading={busy} className="w-fit">เปลี่ยนรหัสผ่าน</Button>
      </form>
      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-sm font-medium text-red-300">ลบบัญชี</h3>
        <p className="mt-1 text-sm text-muted">ลบโปรเจกต์ วิดีโอ เฟรม ผลวิเคราะห์ API key และประวัติทั้งหมดของบัญชีนี้ กู้คืนไม่ได้</p>
        {!delOpen ? <Button variant="danger" className="mt-3" onClick={() => setDelOpen(true)}>ลบบัญชีของฉัน…</Button> : (
          <form onSubmit={remove} className="mt-3 grid gap-3 sm:max-w-sm" role="group" aria-label="ยืนยันลบบัญชี">
            <label className="text-sm">ใส่รหัสผ่านเพื่อยืนยัน<input className={input} type="password" autoComplete="current-password" required value={delPw} onChange={(e) => setDelPw(e.target.value)} /></label>
            {delErr && <p role="alert" className="text-sm text-red-300">{delErr}</p>}
            <div className="flex gap-2"><Button type="submit" variant="danger" loading={delBusy}>ลบถาวร</Button><Button type="button" onClick={() => { setDelOpen(false); setDelPw(''); setDelErr(null); }}>ยกเลิก</Button></div>
          </form>
        )}
      </div>
    </Card>
  );
}
