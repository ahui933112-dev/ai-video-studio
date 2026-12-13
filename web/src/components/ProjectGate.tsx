import { Link, Navigate } from 'react-router-dom';
import { FolderOpen } from 'lucide-react';
import { api } from '../api';
import { useAsync } from '../hooks';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from './ui';
import { ProjectCard } from './ProjectCard';

/** หน้าที่ต้องเลือกโปรเจกต์ก่อน: ไปยังโปรเจกต์ล่าสุดอัตโนมัติ หรือให้เลือก */
export default function ProjectGate({ suffix, title }: { suffix: string; title: string }) {
  const { data, error, loading, reload } = useAsync(() => api.listProjects());
  if (loading) return <div className="space-y-3"><Skeleton className="h-10 w-48" /><Skeleton className="h-24" /></div>;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const last = localStorage.getItem('lastProject');
  if (last && data!.some((p) => p.id === last)) return <Navigate to={`/projects/${last}/${suffix}`} replace />;
  return (
    <div className="fade-up">
      <PageHeader title={title} subtitle="เลือกโปรเจกต์ที่ต้องการทำงานต่อ" />
      {data!.length === 0 ? (
        <EmptyState icon={FolderOpen} title="ยังไม่มีโปรเจกต์" text="สร้างโปรเจกต์และอัปโหลดวิดีโอก่อน" action={<Link to="/new"><Button variant="primary">สร้างโปรเจกต์</Button></Link>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data!.map((p) => <div key={p.id} onClick={() => localStorage.setItem('lastProject', p.id)}><ProjectCard project={p} to={`/projects/${p.id}/${suffix}`} /></div>)}
        </div>
      )}
    </div>
  );
}
