import { useCallback, useEffect, useState } from 'react';
import { Combine, ImagePlus, Plus, Trash2, Users } from 'lucide-react';
import { ReferencePicker } from '../components/ReferencePicker';
import { api } from '../api';
import type { Entity, Project } from '../types';
import ProjectShell from '../components/ProjectShell';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { fmtTime } from '../utils';

type Kind = 'characters' | 'objects';
const CHAR_FIELDS = [
  ['face', 'ใบหน้า'], ['hairStyle', 'ทรงผม'], ['hairColor', 'สีผม'], ['clothing', 'เสื้อผ้า'], ['body', 'รูปร่าง'], ['accessories', 'เครื่องประดับ/อุปกรณ์'], ['personalityEvidence', 'บุคลิก (เฉพาะที่เห็นจากพฤติกรรมในภาพ)'],
] as const;
const OBJ_FIELDS = [['description', 'รายละเอียด']] as const;

export function CharacterLibrary() {
  return <ProjectShell title="Character Library" subtitle="ตัวละครที่พบในวิดีโอ — ใช้รหัสอ้างอิงเดิมในทุก Scene เพื่อความต่อเนื่อง">{(p) => <Library project={p} kind="characters" />}</ProjectShell>;
}
export function ObjectLibrary() {
  return <ProjectShell title="Object Library" subtitle="วัตถุสำคัญที่พบในวิดีโอ">{(p) => <Library project={p} kind="objects" />}</ProjectShell>;
}

function Library({ project, kind }: { project: Project; kind: Kind }) {
  const pid = project.id;
  const [items, setItems] = useState<Entity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opErr, setOpErr] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [del, setDel] = useState<Entity | null>(null);
  const label = kind === 'characters' ? 'ตัวละคร' : 'วัตถุ';

  const load = useCallback(async () => { try { setItems(await api.entities(pid, kind)); setError(null); } catch (e: any) { setError(e.message); } }, [pid, kind]);
  useEffect(() => { setItems(null); load(); }, [load]);

  async function add() {
    if (!newName.trim()) return;
    setOpErr(null);
    try { await api.createEntity(pid, kind, newName.trim()); setNewName(''); await load(); } catch (e: any) { setOpErr(e.message); }
  }
  const run = async (fn: () => Promise<unknown>) => { setOpErr(null); try { await fn(); await load(); } catch (e: any) { setOpErr(e.message); } };

  return (
    <div className="space-y-5">
      <Card>
        <p className="mb-3 text-xs text-muted">รายการที่ AI สร้างเป็นข้อมูล “คาดการณ์จากภาพ” ไม่ใช่ข้อเท็จจริงที่ยืนยันแล้ว ตรวจและแก้ไขได้ — ข้อความที่คุณแก้จะไม่ถูกเขียนทับเมื่อวิเคราะห์ใหม่ ภาพอ้างอิงที่ AI สร้างขึ้นจะไม่ถูกแสดงเป็นเฟรมต้นฉบับ</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input aria-label={`ชื่อ${label}ใหม่`} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={100} placeholder={`เพิ่ม${label}เอง เช่น ${kind === 'characters' ? 'หญิงสาวเสื้อแดง' : 'รถยนต์สีขาว'}`}
            className="min-h-11 flex-1 rounded-xl border border-line bg-panel2 px-3 text-sm outline-none focus:border-accent" />
          <Button type="submit" variant="primary" disabled={!newName.trim()}><Plus className="size-4" />เพิ่ม</Button>
        </form>
        {opErr && <p role="alert" className="mt-2 text-sm text-red-300">{opErr}</p>}
      </Card>

      {!items ? (error ? <ErrorState message={error} onRetry={load} /> : <div className="space-y-3"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>)
        : items.length === 0 ? <EmptyState icon={Users} title={`ยังไม่มี${label}`} text={`ไปที่ Scene Analyzer แล้วกด “วิเคราะห์ Scene ด้วย AI” หรือเพิ่มเองด้านบน`} />
        : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {items.map((e) => (
              <EntityCard key={e.id + e.updatedAt} pid={pid} e={e} kind={kind} others={items.filter((x) => x.id !== e.id)}
                onReload={load} onSave={(b) => run(() => api.patchEntity(pid, kind, e.id, b))} onMerge={(into) => run(() => api.mergeEntity(pid, kind, e.id, into))} onDelete={() => setDel(e)} />
            ))}
          </ul>
        )}
      <ConfirmDialog open={!!del} danger title={`ลบ ${del?.ref} ${del?.name}?`} text="รายการนี้และบันทึกการปรากฏใน Scene จะถูกลบ (ข้อความใน Scene ที่เคยเขียนไว้ไม่ถูกแก้)" confirmLabel="ลบ"
        onConfirm={() => { const d = del!; setDel(null); run(() => api.deleteEntity(pid, kind, d.id)); }} onCancel={() => setDel(null)} />
    </div>
  );
}

function EntityCard({ pid, e, kind, others, onSave, onReload, onMerge, onDelete }: { pid: string; e: Entity; kind: Kind; others: Entity[]; onSave: (b: object) => void; onReload: () => void; onMerge: (into: string) => void; onDelete: () => void }) {
  const fields = kind === 'characters' ? CHAR_FIELDS : OBJ_FIELDS;
  const [name, setName] = useState(e.name);
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(([k]) => [k, String(e.data[k] ?? '')])));
  const [mergeInto, setMergeInto] = useState('');
  const [picking, setPicking] = useState(false);
  const ref = e.data.reference as { frameIdx: number; ts: number; crop: unknown } | undefined;
  const dirty = (k: string) => vals[k] !== String(e.data[k] ?? '');
  const input = 'mt-1 w-full rounded-xl border border-line bg-panel2 px-3 py-2 text-sm text-white outline-none focus:border-accent';
  return (
    <li className="rounded-2xl border border-line bg-panel p-4" data-testid="entity-card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge tone="accent">{e.ref}</Badge>
        <Badge tone={e.source === 'ai' ? 'neutral' : 'warn'}>{e.source === 'ai' ? 'AI สร้าง (คาดการณ์)' : 'เพิ่มเอง'}</Badge>
        {e.data.userEdited ? <Badge tone="warn">ผู้ใช้แก้ไข</Badge> : null}
      </div>
      <div className="mb-3 flex items-center gap-3">
        {ref ? <img src={api.referenceUrl(pid, kind, e.id, `?v=${encodeURIComponent(e.updatedAt)}`)} alt={`ภาพอ้างอิง ${e.ref}`} className="size-24 rounded-xl border border-line bg-panel2 object-cover" />
          : <div className="grid size-24 place-items-center rounded-xl border border-dashed border-line text-center text-[11px] text-muted">ยังไม่มีภาพอ้างอิง</div>}
        <div className="min-w-0 text-xs text-muted">
          {ref ? <p className="mb-1">ครอปจากเฟรมต้นฉบับ #{ref.frameIdx} ({fmtTime(ref.ts, true)}){ref.crop ? '' : ' (ทั้งภาพ)'}</p> : <p className="mb-1">เลือกจากเฟรมของวิดีโอจริงเท่านั้น</p>}
          <div className="flex flex-wrap gap-2"><Button onClick={() => setPicking(true)}><ImagePlus className="size-4" />{ref ? 'เปลี่ยนภาพอ้างอิง' : 'เลือกภาพอ้างอิง'}</Button>
            {ref && <Button variant="ghost" onClick={async () => { await api.deleteReference(pid, kind, e.id); onReload(); }}>ลบภาพ</Button>}</div>
        </div>
      </div>
      {picking && <ReferencePicker pid={pid} entity={e} kind={kind} onClose={() => setPicking(false)} onSaved={() => { setPicking(false); onReload(); }} />}
      <label className="block text-xs text-muted">ชื่อ<input className={input + ' min-h-11'} value={name} maxLength={100} onChange={(x) => setName(x.target.value)} onBlur={() => name.trim() && name !== e.name && onSave({ name: name.trim() })} aria-label={`ชื่อ ${e.ref}`} /></label>
      <div className="mt-2 space-y-2">
        {fields.map(([k, l]) => (
          <label key={k} className="block text-xs text-muted">{l}
            <textarea rows={kind === 'objects' ? 3 : 1} className={input} value={vals[k]} maxLength={1000} aria-label={`${l} ${e.ref}`}
              onChange={(x) => setVals((v) => ({ ...v, [k]: x.target.value }))} onBlur={() => dirty(k) && onSave({ data: { [k]: vals[k] } })} />
          </label>
        ))}
      </div>
      <div className="mt-3">
        <div className="mb-1 text-xs text-muted">ปรากฏใน {e.appearances.length} Scene</div>
        {e.appearances.length === 0 ? <p className="text-xs text-muted">ยังไม่ผูกกับ Scene</p> : (
          <div className="flex flex-wrap gap-1.5">
            {e.appearances.map((a) => <Badge key={a.id}>{a.sceneIdx != null ? `Scene ${a.sceneIdx + 1}` : 'Scene'}{a.start != null ? ` · ${fmtTime(a.start, true)}` : ''}</Badge>)}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {others.length > 0 && (
          <>
            <select aria-label={`รวม ${e.ref} เข้ากับ`} value={mergeInto} onChange={(x) => setMergeInto(x.target.value)} className="min-h-11 rounded-xl border border-line bg-panel2 px-2 text-sm text-white">
              <option value="">รวมเข้ากับ…</option>{others.map((o) => <option key={o.id} value={o.id}>{o.ref} {o.name}</option>)}
            </select>
            <Button disabled={!mergeInto} onClick={() => onMerge(mergeInto)}><Combine className="size-4" />รวม</Button>
          </>
        )}
        <Button variant="danger" className="ml-auto" onClick={onDelete}><Trash2 className="size-4" />ลบ</Button>
      </div>
    </li>
  );
}
