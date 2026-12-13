import { Link } from 'react-router-dom';
import { CheckCircle2, CircleDashed, FilePlus2, FolderOpen, XCircle } from 'lucide-react';
import { api } from '../api';
import { useAsync } from '../hooks';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from '../components/ui';
import { ProjectCard } from '../components/ProjectCard';
import { fmtBytes, fmtDate, fmtTime } from '../utils';

function StatusRow({ label, state, detail }: { label: string; state: 'ok' | 'bad' | 'todo'; detail: string }) {
  const Icon = state === 'ok' ? CheckCircle2 : state === 'bad' ? XCircle : CircleDashed;
  const color = state === 'ok' ? 'text-emerald-400' : state === 'bad' ? 'text-red-400' : 'text-muted';
  return (
    <li className="flex items-start gap-3 py-2">
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} />
      <div className="min-w-0 flex-1">
        <div className="text-sm">{label}</div>
        <div className="truncate text-xs text-muted">{detail}</div>
      </div>
    </li>
  );
}

export default function Dashboard() {
  const stats = useAsync(api.stats);
  const projects = useAsync(() => api.listProjects());
  const events = useAsync(api.events);
  const health = useAsync(api.health);
  const provs = useAsync(api.providers);

  const refresh = () => { stats.reload(); projects.reload(); events.reload(); health.reload(); provs.reload(true); };

  return (
    <div className="fade-up">
      <PageHeader
        title="Dashboard"
        subtitle="ภาพรวมโปรเจกต์และสถานะระบบ"
        actions={<Link to="/new"><Button variant="primary"><FilePlus2 className="size-4" />โปรเจกต์ใหม่</Button></Link>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.loading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[74px]" />)
        ) : stats.error ? (
          <div className="col-span-full"><ErrorState message={stats.error} onRetry={refresh} /></div>
        ) : (
          <>
            <Stat label="โปรเจกต์" value={stats.data!.projects} />
            <Stat label="วิดีโอที่อัปโหลด" value={stats.data!.videos} />
            <Stat label="พื้นที่ที่ใช้" value={fmtBytes(stats.data!.storageBytes)} />
            <Stat label="ความยาวรวม" value={fmtTime(stats.data!.totalSeconds)} />
          </>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-medium">โปรเจกต์ล่าสุด</h2>
              <Link to="/history" className="text-sm text-muted hover:text-white">ดูทั้งหมด</Link>
            </div>
            {projects.loading ? (
              <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[88px]" />)}</div>
            ) : projects.error ? (
              <ErrorState message={projects.error} onRetry={projects.reload} />
            ) : projects.data!.length === 0 ? (
              <EmptyState icon={FolderOpen} title="ยังไม่มีโปรเจกต์" text="เริ่มจากสร้างโปรเจกต์แล้วอัปโหลดวิดีโอต้นฉบับที่ต้องการวิเคราะห์"
                action={<Link to="/new"><Button variant="primary">สร้างโปรเจกต์แรก</Button></Link>} />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">{projects.data!.slice(0, 6).map((p) => <ProjectCard key={p.id} project={p} />)}</div>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 font-medium">ประวัติการประมวลผลล่าสุด</h2>
            {events.loading ? <Skeleton className="h-24" /> : events.error ? <ErrorState message={events.error} onRetry={events.reload} /> :
              events.data!.length === 0 ? <p className="text-sm text-muted">ยังไม่มีกิจกรรม</p> : (
                <ul className="divide-y divide-line">
                  {events.data!.slice(0, 8).map((e) => (
                    <li key={e.id} className="flex items-start gap-3 py-2.5 text-sm">
                      <Badge tone={e.status === 'success' ? 'ok' : 'bad'}>{e.kind}</Badge>
                      <div className="min-w-0 flex-1">
                        <div className="break-words">{e.message}</div>
                        <div className="text-xs text-muted">{e.projectName} · {fmtDate(e.createdAt)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </Card>
        </div>

        <Card className="h-fit">
          <h2 className="mb-1 font-medium">สถานะระบบ</h2>
          <p className="mb-2 text-xs text-muted">แสดงเฉพาะสิ่งที่ตรวจสอบจริงจากเซิร์ฟเวอร์</p>
          {health.loading ? <Skeleton className="h-40" /> : health.error ? (
            <ErrorState message={health.error} onRetry={health.reload} />
          ) : (
            <ul className="divide-y divide-line">
              <StatusRow label="Backend API" state="ok" detail={`อัปโหลดสูงสุด ${fmtBytes(health.data!.limits.maxUploadBytes)} · ${health.data!.limits.formats.join(' ')}`} />
              <StatusRow label="FFmpeg" state={health.data!.tools.ffmpeg.ok ? 'ok' : 'bad'} detail={health.data!.tools.ffmpeg.ok ? health.data!.tools.ffmpeg.version.slice(0, 40) : 'ไม่พบ ffmpeg บนเซิร์ฟเวอร์'} />
              <StatusRow label="FFprobe" state={health.data!.tools.ffprobe.ok ? 'ok' : 'bad'} detail={health.data!.tools.ffprobe.ok ? health.data!.tools.ffprobe.version.slice(0, 40) : 'ไม่พบ ffprobe บนเซิร์ฟเวอร์'} />
              <StatusRow label="PySceneDetect + OpenCV" state={health.data!.tools.scenedetect?.ok ? 'ok' : 'bad'} detail={health.data!.tools.scenedetect?.ok ? 'พร้อมใช้งาน' : 'ไม่พบ — ใช้วิธี FFmpeg แทนได้'} />
              <StatusRow label="AI Vision (Ollama / API)" {...aiStatus(provs.data?.providers, provs.error)} />
              <StatusRow label="Whisper (ถอดเสียง)" state="todo" detail="ยังไม่ได้พัฒนา — Phase 4" />
              <StatusRow label="Supabase / Auth" state="todo" detail="ยังไม่ได้พัฒนา — Phase 7 (ตอนนี้ใช้ SQLite ในเครื่อง ผู้ใช้เดียว)" />
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function aiStatus(list: import('../types').Provider[] | undefined, error: string | null): { state: 'ok' | 'bad' | 'todo'; detail: string } {
  if (error) return { state: 'bad', detail: 'โหลดสถานะไม่ได้' };
  if (!list) return { state: 'todo', detail: '…' };
  const on = list.filter((p) => p.enabled);
  if (!on.length) return { state: 'todo', detail: 'ยังไม่ได้ตั้งค่า Provider — ไปที่ API Settings' };
  const tested = on.filter((p) => p.lastTestOk);
  if (!tested.length) return { state: 'todo', detail: `ตั้งค่าแล้ว ${on.length} ราย แต่ยังไม่ผ่านการทดสอบการเชื่อมต่อ` };
  return { state: 'ok', detail: `ทดสอบผ่าน ${tested.length}/${on.length} ราย` };
}
