import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Download, Pencil, Trash2, Check, X } from 'lucide-react';
import { api } from '../api';
import { useAsync } from '../hooks';
import type { Project } from '../types';
import { Badge, Button, Card, ConfirmDialog, ErrorState, PageHeader, Skeleton, Stat } from '../components/ui';
import { UploadZone } from '../components/UploadZone';
import { RangeSelector } from '../components/RangeSelector';
import { fmtBytes, fmtTime, gcdRatio, orientationLabel } from '../utils';

export default function VideoAnalyzer() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { data: project, setData, error, loading, reload } = useAsync(() => api.getProject(id), [id]);
  const health = useAsync(api.health);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => { if (project) localStorage.setItem('lastProject', project.id); }, [project]);

  if (loading) {
    return <div className="space-y-4"><Skeleton className="h-9 w-64" /><Skeleton className="aspect-video max-h-96 w-full" /><Skeleton className="h-40" /></div>;
  }
  if (error || !project) {
    if (localStorage.getItem('lastProject') === id) localStorage.removeItem('lastProject');
    return <ErrorState message={error ?? 'ไม่พบโปรเจกต์'} onRetry={reload} />;
  }

  const v = project.video;
  const set = (p: Project) => setData(p);

  async function saveName() {
    if (renaming === null) return;
    const name = renaming.trim();
    if (!name) return setActionError('ชื่อโปรเจกต์ห้ามว่าง');
    try { set(await api.renameProject(project!.id, name)); setRenaming(null); setActionError(null); }
    catch (e: any) { setActionError(e.message); }
  }

  async function removeVideo() {
    setBusy(true);
    try { await api.deleteVideo(project!.id); setConfirmDel(false); setActionError(null); await reload(true); }
    catch (e: any) { setActionError(e.message); setConfirmDel(false); }
    finally { setBusy(false); }
  }

  const title = renaming !== null ? (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); saveName(); }}>
      <input autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={120} aria-label="ชื่อโปรเจกต์"
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-accent bg-panel2 px-3 text-lg outline-none" />
      <Button type="submit" variant="primary" aria-label="บันทึกชื่อ"><Check className="size-4" /></Button>
      <Button type="button" onClick={() => setRenaming(null)} aria-label="ยกเลิก"><X className="size-4" /></Button>
    </form>
  ) : null;

  return (
    <div className="fade-up">
      {title ? <div className="mb-6">{title}</div> : (
        <PageHeader
          title={project.name}
          subtitle={project.description || 'Video Analyzer'}
          actions={<Button variant="ghost" onClick={() => setRenaming(project.name)} aria-label="เปลี่ยนชื่อโปรเจกต์"><Pencil className="size-4" />เปลี่ยนชื่อ</Button>}
        />
      )}
      {actionError && <p role="alert" className="mb-4 text-sm text-red-300">{actionError}</p>}

      {!v ? (
        health.error ? (
          <ErrorState message={health.error} onRetry={health.reload} />
        ) : health.data && !health.data.tools.ffprobe.ok ? (
          <ErrorState message="เซิร์ฟเวอร์ไม่พบ ffprobe จึงอ่านข้อมูลวิดีโอไม่ได้ กรุณาติดตั้ง FFmpeg ก่อน" onRetry={health.reload} />
        ) : health.data ? (
          <UploadZone projectId={project.id} maxBytes={health.data.limits.maxUploadBytes} onDone={set} />
        ) : <Skeleton className="h-56" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="space-y-6">
            <div className="overflow-hidden rounded-2xl border border-line bg-black">
              <video
                ref={videoRef} key={v.id} controls playsInline preload="metadata"
                poster={v.hasPoster ? api.posterUrl(project.id) + `?v=${v.id}` : undefined}
                src={api.videoUrl(project.id)}
                className="mx-auto max-h-[70vh] w-full"
                style={{ aspectRatio: `${v.displayWidth} / ${v.displayHeight}` }}
              />
            </div>
            <Card>
              <h2 className="mb-1 font-medium">เลือกช่วงที่จะวิเคราะห์</h2>
              <p className="text-xs text-muted">ถ้าไม่กำหนด ระบบจะวิเคราะห์ทั้งวิดีโอ (ใช้ในขั้นแยกเฟรม Phase 2)</p>
              <RangeSelector
                duration={v.duration} fps={v.fps}
                savedStart={project.analysisStart} savedEnd={project.analysisEnd}
                getCurrentTime={() => videoRef.current?.currentTime ?? 0}
                onSave={async (s, e) => set(await api.setRange(project.id, s, e))}
              />
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="font-medium">ข้อมูลวิดีโอ</h2>
                <Badge tone="accent">{orientationLabel[v.orientation]}</Badge>
              </div>
              <p className="mb-3 truncate text-sm text-muted" title={v.originalName}>{v.originalName}</p>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="ความยาว" value={fmtTime(v.duration, true)} />
                <Stat label="ความละเอียด" value={`${v.displayWidth}×${v.displayHeight}`} hint={`อัตราส่วน ${gcdRatio(v.displayWidth, v.displayHeight)}${v.rotation ? ` · หมุน ${v.rotation}°` : ''}`} />
                <Stat label="FPS" value={v.fps ? v.fps.toFixed(v.fps % 1 ? 3 : 0) : 'ไม่ทราบ'} hint={v.fpsIsVariable ? 'Variable frame rate (ค่าเฉลี่ย)' : undefined} />
                <Stat label="จำนวนเฟรม" value={v.frameCount?.toLocaleString() ?? 'ไม่ทราบ'} hint={v.frameCountIsEstimate ? 'ค่าประมาณ (ความยาว × FPS)' : 'นับจากไฟล์'} />
                <Stat label="ขนาดไฟล์" value={fmtBytes(v.sizeBytes)} />
                <Stat label="Bitrate" value={v.bitRate ? `${(v.bitRate / 1e6).toFixed(2)} Mbps` : 'ไม่ทราบ'} />
                <Stat label="Video codec" value={v.videoCodec ?? 'ไม่ทราบ'} />
                <Stat label="เสียง" value={v.hasAudio ? v.audioCodec : 'ไม่มีแทร็กเสียง'} />
                <div className="col-span-2"><Stat label="Container / MIME" value={`${v.container ?? '-'} · ${v.mime}`} /></div>
              </div>
              {!v.hasAudio && <p className="mt-3 text-xs text-amber-300">ไฟล์นี้ไม่มีเสียง ส่วนวิเคราะห์เสียงและบทสนทนา (Phase 4) จะไม่มีข้อมูล</p>}
            </Card>

            <Card>
              <h2 className="mb-3 font-medium">จัดการไฟล์</h2>
              <div className="flex flex-wrap gap-2">
                <a href={api.videoUrl(project.id) + '?download=1'}><Button><Download className="size-4" />ดาวน์โหลดต้นฉบับ</Button></a>
                <Button variant="danger" onClick={() => setConfirmDel(true)}><Trash2 className="size-4" />ลบวิดีโอ</Button>
              </div>
              <p className="mt-3 text-xs text-muted">ขั้นถัดไป: แยกเฟรมและตรวจจับ Scene จะเปิดใช้ใน Phase 2 (<Link to="/frames" className="underline">Frame Explorer</Link>)</p>
            </Card>
          </div>
        </div>
      )}

      <ConfirmDialog open={confirmDel} danger busy={busy} title="ลบวิดีโอนี้?"
        text="ไฟล์วิดีโอและช่วงวิเคราะห์ที่ตั้งไว้จะถูกลบถาวร ชื่อโปรเจกต์ยังอยู่และอัปโหลดวิดีโอใหม่ได้"
        confirmLabel="ลบวิดีโอ" onConfirm={removeVideo} onCancel={() => setConfirmDel(false)} />
      <div className="mt-8"><Button variant="ghost" onClick={() => nav('/history')}>← กลับไปประวัติโปรเจกต์</Button></div>
    </div>
  );
}
