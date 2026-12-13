import { Link } from 'react-router-dom';
import { Film } from 'lucide-react';
import type { Project } from '../types';
import { api } from '../api';
import { fmtDate, fmtTime, orientationLabel } from '../utils';
import { Badge } from './ui';

export function Thumb({ project, className = '' }: { project: Project; className?: string }) {
  return (
    <div className={`relative overflow-hidden bg-panel2 ${className}`}>
      {project.video?.hasPoster ? (
        <img src={api.posterUrl(project.id) + `?v=${project.video.id}`} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center text-muted"><Film className="size-6" /></div>
      )}
      {project.video && (
        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] tabular-nums">{fmtTime(project.video.duration)}</span>
      )}
    </div>
  );
}

export function ProjectCard({ project, to }: { project: Project; to?: string }) {
  const v = project.video;
  return (
    <Link
      to={to ?? `/projects/${project.id}/analyzer`}
      className="group flex gap-3 rounded-2xl border border-line bg-panel p-3 transition hover:border-accent/60 min-h-11"
    >
      <Thumb project={project} className="h-16 w-24 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium group-hover:text-white">{project.name}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {v ? (
            <>
              <Badge>{v.displayWidth}×{v.displayHeight}</Badge>
              <Badge>{orientationLabel[v.orientation]}</Badge>
            </>
          ) : (
            <Badge tone="warn">ยังไม่มีวิดีโอ</Badge>
          )}
        </div>
        <div className="mt-1 text-[11px] text-muted">แก้ไข {fmtDate(project.updatedAt)}</div>
      </div>
    </Link>
  );
}
