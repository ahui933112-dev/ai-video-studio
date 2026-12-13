import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Copy, FolderOpen, Pencil, Search, Trash2, Check, X } from 'lucide-react';
import { api } from '../api';
import { useAsync, useDebounced } from '../hooks';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, PageHeader, Skeleton } from '../components/ui';
import { Thumb } from '../components/ProjectCard';
import type { Project } from '../types';
import { fmtBytes, fmtDate } from '../utils';

export default function History() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync(() => api.listProjects(dq.trim() || undefined), [dq]);
  const events = useAsync(api.events);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [toDelete, setToDelete] = useState<Project | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key); setActionError(null);
    try { await fn(); } catch (e: any) { setActionError(e.message); } finally { setBusy(null); }
  }

  const rename = () => editing && run('rename', async () => {
    if (!editing.name.trim()) throw new Error('ชื่อโปรเจกต์ห้ามว่าง');
    await api.renameProject(editing.id, editing.name.trim());
    setEditing(null); await reload(true);
  });
  const duplicate = (p: Project) => run('dup' + p.id, async () => { await api.duplicateProject(p.id); await reload(true); events.reload(true); });
  const remove = () => toDelete && run('del', async () => {
    await api.deleteProject(toDelete.id);
    if (localStorage.getItem('lastProject') === toDelete.id) localStorage.removeItem('lastProject');
    setToDelete(null); await reload(true); events.reload(true);
  });

  return (
    <div className="fade-up">
      <PageHeader title="Project History" subtitle="จัดการโปรเจกต์ทั้งหมด: ค้นหา เปลี่ยนชื่อ ทำสำเนา และลบ" />

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาโปรเจกต์" aria-label="ค้นหาโปรเจกต์"
          className="min-h-11 w-full rounded-xl border border-line bg-panel pl-10 pr-3 text-sm outline-none focus:border-accent" />
      </div>
      {actionError && <p role="alert" className="mb-3 text-sm text-red-300">{actionError}</p>}

      {loading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : data!.length === 0 ? (
        <EmptyState icon={FolderOpen} title={dq ? 'ไม่พบโปรเจกต์ที่ค้นหา' : 'ยังไม่มีโปรเจกต์'}
          action={!dq && <Link to="/new"><Button variant="primary">สร้างโปรเจกต์</Button></Link>} />
      ) : (
        <ul className="space-y-3">
          {data!.map((p) => (
            <li key={p.id} className="rounded-2xl border border-line bg-panel p-3">
              <div className="flex gap-3">
                <Link to={`/projects/${p.id}/analyzer`} aria-label={`เปิด ${p.name}`}><Thumb project={p} className="h-16 w-24 shrink-0 rounded-lg" /></Link>
                <div className="min-w-0 flex-1">
                  {editing?.id === p.id ? (
                    <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                      <input autoFocus value={editing.name} onChange={(e) => setEditing({ id: p.id, name: e.target.value })} maxLength={120}
                        className="min-h-11 min-w-0 flex-1 rounded-xl border border-accent bg-panel2 px-3 text-sm outline-none" aria-label="ชื่อโปรเจกต์ใหม่" />
                      <Button type="submit" variant="primary" loading={busy === 'rename'} aria-label="บันทึกชื่อ"><Check className="size-4" /></Button>
                      <Button type="button" onClick={() => setEditing(null)} aria-label="ยกเลิก"><X className="size-4" /></Button>
                    </form>
                  ) : (
                    <Link to={`/projects/${p.id}/analyzer`} className="block truncate font-medium hover:text-white">{p.name}</Link>
                  )}
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {p.video ? <><Badge>{p.video.originalName}</Badge><Badge>{fmtBytes(p.video.sizeBytes)}</Badge></> : <Badge tone="warn">ยังไม่มีวิดีโอ</Badge>}
                  </div>
                  <div className="mt-1 text-[11px] text-muted">สร้าง {fmtDate(p.createdAt)} · แก้ไข {fmtDate(p.updatedAt)}</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                <Button onClick={() => nav(`/projects/${p.id}/analyzer`)}><FolderOpen className="size-4" />เปิด</Button>
                <Button onClick={() => setEditing({ id: p.id, name: p.name })}><Pencil className="size-4" />เปลี่ยนชื่อ</Button>
                <Button onClick={() => duplicate(p)} loading={busy === 'dup' + p.id}><Copy className="size-4" />ทำสำเนา</Button>
                <Button variant="danger" onClick={() => setToDelete(p)}><Trash2 className="size-4" />ลบ</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Card className="mt-8">
        <h2 className="mb-3 font-medium">Processing History</h2>
        {events.loading ? <Skeleton className="h-24" /> : events.error ? <ErrorState message={events.error} onRetry={events.reload} /> :
          events.data!.length === 0 ? <p className="text-sm text-muted">ยังไม่มีกิจกรรม</p> : (
            <ul className="divide-y divide-line">
              {events.data!.map((e) => (
                <li key={e.id} className="flex items-start gap-3 py-2.5 text-sm">
                  <Badge tone={e.status === 'success' ? 'ok' : 'bad'}>{e.kind}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className="break-words">{e.message}</div>
                    <div className="text-xs text-muted">{e.projectName} · {new Date(e.createdAt).toLocaleString('th-TH')}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Card>

      <ConfirmDialog open={!!toDelete} danger busy={busy === 'del'} title="ลบโปรเจกต์นี้?"
        text={`"${toDelete?.name}" และไฟล์วิดีโอทั้งหมดของโปรเจกต์จะถูกลบถาวร ไม่สามารถกู้คืนได้`}
        confirmLabel="ลบถาวร" onConfirm={remove} onCancel={() => setToDelete(null)} />
    </div>
  );
}
