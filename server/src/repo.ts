import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { paths } from './config.js';
import { uid } from './context.js';
import type { VideoMeta } from './media.js';


export const now = () => new Date().toISOString();
export const newId = () => nanoid(16);
export const ID_RE = /^[A-Za-z0-9_-]{10,32}$/;

export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  analysis_start: number | null;
  analysis_end: number | null;
  created_at: string;
  updated_at: string;
}

const VIDEO_COLS = `id, project_id, original_name, mime, size_bytes, container, duration, width, height,
  display_width, display_height, rotation, orientation, fps, fps_is_variable, frame_count,
  frame_count_is_estimate, video_codec, audio_codec, has_audio, bit_rate, created_at,
  (poster_name IS NOT NULL) AS has_poster`;

function mapVideo(r: any) {
  if (!r) return null;
  return {
    id: r.id,
    projectId: r.project_id,
    originalName: r.original_name,
    mime: r.mime,
    sizeBytes: r.size_bytes,
    container: r.container,
    duration: r.duration,
    width: r.width,
    height: r.height,
    displayWidth: r.display_width,
    displayHeight: r.display_height,
    rotation: r.rotation,
    orientation: r.orientation,
    fps: r.fps,
    fpsIsVariable: !!r.fps_is_variable,
    frameCount: r.frame_count,
    frameCountIsEstimate: !!r.frame_count_is_estimate,
    videoCodec: r.video_codec,
    audioCodec: r.audio_codec,
    hasAudio: !!r.has_audio,
    bitRate: r.bit_rate,
    hasPoster: !!r.has_poster,
    createdAt: r.created_at,
  };
}

function mapProject(p: ProjectRow, video: any) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    analysisStart: p.analysis_start,
    analysisEnd: p.analysis_end,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    video: mapVideo(video),
  };
}

export function listProjects(q?: string, limit = 100) {
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%` : null;
  const rows = db
    .prepare(
      `SELECT * FROM projects WHERE user_id = ? ${like ? "AND (name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')" : ''}
       ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(...(like ? [uid(), like, like, limit] : [uid(), limit])) as unknown as ProjectRow[];
  const vq = db.prepare(`SELECT ${VIDEO_COLS} FROM videos WHERE project_id = ?`);
  return rows.map((p) => mapProject(p, vq.get(p.id)));
}

export function getProjectRow(id: string): ProjectRow | undefined {
  return db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, uid()) as unknown as
    | ProjectRow
    | undefined;
}

export function getProject(id: string) {
  const p = getProjectRow(id);
  if (!p) return null;
  return mapProject(p, db.prepare(`SELECT ${VIDEO_COLS} FROM videos WHERE project_id = ?`).get(id));
}

export function createProject(name: string, description = '') {
  const id = newId();
  const t = now();
  db.prepare(
    'INSERT INTO projects (id, user_id, name, description, created_at, updated_at) VALUES (?,?,?,?,?,?)',
  ).run(id, uid(), name, description, t, t);
  logEvent(id, name, 'project', 'success', 'สร้างโปรเจกต์');
  return getProject(id)!;
}

export function updateProject(id: string, patch: { name?: string; description?: string }) {
  const p = getProjectRow(id);
  if (!p) return null;
  db.prepare('UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(
    patch.name ?? p.name,
    patch.description ?? p.description,
    now(),
    id,
  );
  if (patch.name && patch.name !== p.name) logEvent(id, patch.name, 'project', 'success', `เปลี่ยนชื่อจาก "${p.name}"`);
  return getProject(id);
}

export function setAnalysisRange(id: string, start: number | null, end: number | null) {
  db.prepare('UPDATE projects SET analysis_start = ?, analysis_end = ?, updated_at = ? WHERE id = ?').run(
    start,
    end,
    now(),
    id,
  );
}

export function deleteProject(id: string) {
  const p = getProjectRow(id);
  if (!p) return false;
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  fs.rmSync(paths.project(id), { recursive: true, force: true });
  logEvent(null, p.name, 'project', 'success', `ลบโปรเจกต์ "${p.name}" และไฟล์ทั้งหมด`);
  return true;
}

export function duplicateProject(id: string) {
  const p = getProjectRow(id);
  if (!p) return null;
  const copy = createProject(`${p.name} (copy)`, p.description);
  const v = db.prepare('SELECT * FROM videos WHERE project_id = ?').get(id) as any;
  if (v) {
    fs.mkdirSync(paths.project(copy.id), { recursive: true });
    fs.copyFileSync(path.join(paths.project(id), v.stored_name), path.join(paths.project(copy.id), v.stored_name));
    if (v.poster_name) {
      fs.copyFileSync(path.join(paths.project(id), v.poster_name), path.join(paths.project(copy.id), v.poster_name));
    }
    db.prepare(
      `INSERT INTO videos (id, project_id, original_name, stored_name, poster_name, mime, size_bytes, container, duration,
        width, height, display_width, display_height, rotation, orientation, fps, fps_is_variable, frame_count,
        frame_count_is_estimate, video_codec, audio_codec, has_audio, bit_rate, raw_probe, created_at)
       SELECT ?, ?, original_name, stored_name, poster_name, mime, size_bytes, container, duration,
        width, height, display_width, display_height, rotation, orientation, fps, fps_is_variable, frame_count,
        frame_count_is_estimate, video_codec, audio_codec, has_audio, bit_rate, raw_probe, ?
       FROM videos WHERE project_id = ?`,
    ).run(newId(), copy.id, now(), id);
    setAnalysisRange(copy.id, p.analysis_start, p.analysis_end);
  }
  return getProject(copy.id);
}

export function getVideoFiles(projectId: string) {
  const v = db
    .prepare('SELECT stored_name, poster_name, mime, original_name FROM videos WHERE project_id = ?')
    .get(projectId) as any;
  return v as { stored_name: string; poster_name: string | null; mime: string; original_name: string } | undefined;
}

export function saveVideo(
  projectId: string,
  f: { originalName: string; storedName: string; posterName: string | null; mime: string; sizeBytes: number },
  m: VideoMeta,
) {
  db.prepare(
    `INSERT INTO videos (id, project_id, original_name, stored_name, poster_name, mime, size_bytes, container, duration,
      width, height, display_width, display_height, rotation, orientation, fps, fps_is_variable, frame_count,
      frame_count_is_estimate, video_codec, audio_codec, has_audio, bit_rate, raw_probe, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    newId(), projectId, f.originalName, f.storedName, f.posterName, f.mime, f.sizeBytes, m.container, m.duration,
    m.width, m.height, m.displayWidth, m.displayHeight, m.rotation, m.orientation, m.fps, m.fpsIsVariable ? 1 : 0,
    m.frameCount, m.frameCountIsEstimate ? 1 : 0, m.videoCodec, m.audioCodec, m.hasAudio ? 1 : 0, m.bitRate,
    JSON.stringify(m.raw), now(),
  );
  db.prepare('UPDATE projects SET analysis_start = NULL, analysis_end = NULL, updated_at = ? WHERE id = ?').run(
    now(),
    projectId,
  );
}

export function removeVideo(projectId: string) {
  const f = getVideoFiles(projectId);
  if (!f) return false;
  db.prepare('DELETE FROM videos WHERE project_id = ?').run(projectId);
  // ข้อมูลที่เกิดจากวิดีโอนี้ (เฟรม/Scene/งาน) ใช้ไม่ได้อีกแล้ว
  for (const t of ['frames', 'frame_set', 'frame_analysis', 'entities', 'transcript_segments','audio_analysis','prompt_elements','prompt_outputs','prompt_improvements', 'recreation_checks', 'scenes', 'jobs']) db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId);
  for (const d of ['frames', 'scene_thumbs', 'audio', 'refs', 'checks']) fs.rmSync(path.join(paths.project(projectId), d), { recursive: true, force: true });
  fs.rmSync(path.join(paths.project(projectId), f.stored_name), { force: true });
  if (f.poster_name) fs.rmSync(path.join(paths.project(projectId), f.poster_name), { force: true });
  setAnalysisRange(projectId, null, null);
  return true;
}

export function logEvent(projectId: string | null, projectName: string, kind: string, status: string, message: string) {
  db.prepare(
    'INSERT INTO processing_events (project_id, project_name, kind, status, message, created_at, user_id) VALUES (?,?,?,?,?,?,?)',
  ).run(projectId, projectName, kind, status, message, now(), uid());
}

export function listEvents(limit = 100) {
  return (
    db.prepare('SELECT * FROM processing_events WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(uid(), limit) as any[]
  ).map((e) => ({
    id: e.id,
    projectId: e.project_id,
    projectName: e.project_name,
    kind: e.kind,
    status: e.status,
    message: e.message,
    createdAt: e.created_at,
  }));
}

export function stats() {
  const r = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM projects WHERE user_id = ?) AS projects,
              (SELECT COUNT(*) FROM videos v JOIN projects p ON p.id = v.project_id WHERE p.user_id = ?) AS videos,
              (SELECT COALESCE(SUM(v.size_bytes),0) FROM videos v JOIN projects p ON p.id = v.project_id WHERE p.user_id = ?) AS bytes,
              (SELECT COALESCE(SUM(v.duration),0) FROM videos v JOIN projects p ON p.id = v.project_id WHERE p.user_id = ?) AS seconds`,
    )
    .get(uid(), uid(), uid(), uid()) as any;
  return { projects: r.projects, videos: r.videos, storageBytes: r.bytes, totalSeconds: r.seconds };
}
