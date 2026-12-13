import { Link, Navigate } from 'react-router-dom';
import { ScanSearch } from 'lucide-react';
import { api } from '../api';
import { useAsync } from '../hooks';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../components/ui';
import { ProjectCard } from '../components/ProjectCard';

export default function AnalyzerIndex() {
  const { data, error, loading, reload } = useAsync(() => api.listProjects());
  if (loading) return <div className="space-y-3"><Skeleton className="h-10 w-48" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  const last = localStorage.getItem('lastProject');
  if (last && data!.some((p) => p.id === last)) return <Navigate to={`/projects/${last}/analyzer`} replace />;

  return (
    <div className="fade-up">
      <PageHeader title="Video Analyzer" subtitle="เลือกโปรเจกต์ที่ต้องการอัปโหลดหรือตรวจสอบวิดีโอ" />
      {data!.length === 0 ? (
        <EmptyState icon={ScanSearch} title="ยังไม่มีโปรเจกต์" text="สร้างโปรเจกต์ก่อน แล้วอัปโหลดวิดีโอเพื่อดูข้อมูลและเลือกช่วงที่จะวิเคราะห์"
          action={<Link to="/new"><Button variant="primary">สร้างโปรเจกต์</Button></Link>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">{data!.map((p) => <ProjectCard key={p.id} project={p} />)}</div>
      )}
    </div>
  );
}
