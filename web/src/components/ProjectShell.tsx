import { useEffect, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAsync } from '../hooks';
import type { Project } from '../types';
import { ErrorState, PageHeader, Skeleton, EmptyState, Button } from './ui';
import { Film } from 'lucide-react';

/** โหลดโปรเจกต์ตาม :id และบังคับว่าต้องมีวิดีโอ ก่อนแสดงหน้าย่อย */
export default function ProjectShell({ title, subtitle, requireVideo = true, children }: { title: string; subtitle?: string; requireVideo?: boolean; children: (p: Project, reload: () => void) => ReactNode }) {
  const { id = '' } = useParams();
  const { data, error, loading, reload } = useAsync(() => api.getProject(id), [id]);
  useEffect(() => { if (data) localStorage.setItem('lastProject', data.id); }, [data]);
  if (loading) return <div className="space-y-4"><Skeleton className="h-9 w-64" /><Skeleton className="h-48" /><Skeleton className="h-48" /></div>;
  if (error || !data) {
    if (localStorage.getItem('lastProject') === id) localStorage.removeItem('lastProject');
    return <ErrorState message={error ?? 'ไม่พบโปรเจกต์'} onRetry={reload} />;
  }
  return (
    <div className="fade-up">
      <PageHeader title={title} subtitle={subtitle ?? undefined} actions={<Link to={`/projects/${data.id}/analyzer`} className="max-w-[12rem] truncate text-sm text-muted hover:text-white" title={data.name}>โปรเจกต์: {data.name}</Link>} />
      {requireVideo && !data.video ? (
        <EmptyState icon={Film} title="โปรเจกต์นี้ยังไม่มีวิดีโอ" text="อัปโหลดวิดีโอต้นฉบับก่อนจึงจะใช้งานส่วนนี้ได้"
          action={<Link to={`/projects/${data.id}/analyzer`}><Button variant="primary">ไปอัปโหลดวิดีโอ</Button></Link>} />
      ) : children(data, reload)}
    </div>
  );
}
