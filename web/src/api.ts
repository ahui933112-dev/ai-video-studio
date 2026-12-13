import type { CheckFull, ExportManifest, Recreation, RecreationsData, TimelineData, PromptsData, PromptImprovement, TranscriptData, TranscribePreview, Segment, AiSettings, AnalysisPreview, Entity, FrameAnalysis, Provider, ProviderInput, TestResult, UsageRow, UsageSummary, ExtractBody, ExtractPreview, FramesPage, Health, Job, Project, Scene, Stats, StudioEvent } from './types';

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any = null) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      ...init,
      headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
    });
  } catch {
    throw new ApiError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบว่า Backend กำลังทำงานอยู่', 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  if (!res.ok) {
    if (res.status === 401 && body?.code === 'auth_required') window.dispatchEvent(new Event('auth-required'));
    throw new ApiError(body?.error ?? `เกิดข้อผิดพลาด (HTTP ${res.status})`, res.status, body);
  }
  return body as T;
}

export type AuthState = { authRequired: boolean; registrationOpen: boolean; user: { id: string; email: string } | null };

export const api = {
  me: () => req<AuthState>('/auth/me'),
  login: (email: string, password: string) => req<{ user: { id: string; email: string } }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (email: string, password: string) => req<{ user: { id: string; email: string } }>('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => req<void>('/auth/logout', { method: 'POST' }),
  changePassword: (current: string, next: string) => req<{ ok: true }>('/auth/password', { method: 'POST', body: JSON.stringify({ current, next }) }),
  deleteAccount: (password: string) => req<void>('/auth/account', { method: 'DELETE', body: JSON.stringify({ password }) }),
  health: () => req<Health>('/health'),
  stats: () => req<{ stats: Stats }>('/stats').then((r) => r.stats),
  events: () => req<{ events: StudioEvent[] }>('/events').then((r) => r.events),
  listProjects: (q?: string) =>
    req<{ projects: Project[] }>('/projects' + (q ? `?q=${encodeURIComponent(q)}` : '')).then((r) => r.projects),
  getProject: (id: string) => req<{ project: Project }>(`/projects/${id}`).then((r) => r.project),
  createProject: (name: string, description?: string) =>
    req<{ project: Project }>('/projects', { method: 'POST', body: JSON.stringify({ name, description }) }).then((r) => r.project),
  renameProject: (id: string, name: string) =>
    req<{ project: Project }>(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }).then((r) => r.project),
  deleteProject: (id: string) => req<void>(`/projects/${id}`, { method: 'DELETE' }),
  duplicateProject: (id: string) => req<{ project: Project }>(`/projects/${id}/duplicate`, { method: 'POST' }).then((r) => r.project),
  deleteVideo: (id: string) => req<void>(`/projects/${id}/video`, { method: 'DELETE' }),
  setRange: (id: string, start: number | null, end: number | null) =>
    req<{ project: Project }>(`/projects/${id}/analysis-range`, { method: 'PUT', body: JSON.stringify({ start, end }) }).then((r) => r.project),
  // jobs
  jobs: (pid: string) => req<{ jobs: Job[] }>(`/projects/${pid}/jobs`).then((r) => r.jobs),
  cancelJob: (jid: string) => req<{ job: Job }>(`/jobs/${jid}/cancel`, { method: 'POST' }).then((r) => r.job),
  // frames
  extractPreview: (pid: string, b: ExtractBody) => {
    const q = new URLSearchParams(Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return req<ExtractPreview>(`/projects/${pid}/extract-preview?${q}`);
  },
  extract: (pid: string, b: ExtractBody) => req<{ job: Job }>(`/projects/${pid}/extract`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.job),
  frames: (pid: string, q: { offset?: number; limit?: number; near?: number }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return req<FramesPage>(`/projects/${pid}/frames?${p}`);
  },
  frameThumb: (pid: string, idx: number, v = '') => `/api/projects/${pid}/frames/${idx}/thumb${v}`,
  frameImage: (pid: string, idx: number) => `/api/projects/${pid}/frames/${idx}/image`,
  frameDownload: (pid: string, idx: number) => `/api/projects/${pid}/frames/${idx}/image?download=1`,
  framesZip: async (pid: string, idxs: number[]) => {
    const res = await fetch(`/api/projects/${pid}/frames/zip`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idxs }) });
    if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? 'ดาวน์โหลดไม่สำเร็จ', res.status);
    return res.blob();
  },
  clearFrames: (pid: string) => req<void>(`/projects/${pid}/frames`, { method: 'DELETE' }),
  // scenes
  scenes: (pid: string) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes`).then((r) => r.scenes),
  detectScenes: (pid: string, b: object) => req<{ job: Job }>(`/projects/${pid}/detect-scenes`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.job),
  initScene: (pid: string) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes/init`, { method: 'POST' }).then((r) => r.scenes),
  splitScene: (pid: string, time: number) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes/split`, { method: 'POST', body: JSON.stringify({ time }) }).then((r) => r.scenes),
  patchScene: (pid: string, sid: string, b: object) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes/${sid}`, { method: 'PATCH', body: JSON.stringify(b) }).then((r) => r.scenes),
  mergeScene: (pid: string, sid: string) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes/${sid}/merge-next`, { method: 'POST' }).then((r) => r.scenes),
  deleteScene: (pid: string, sid: string) => req<{ scenes: Scene[] }>(`/projects/${pid}/scenes/${sid}`, { method: 'DELETE' }).then((r) => r.scenes),
  sceneThumb: (pid: string, sid: string, v = '') => `/api/projects/${pid}/scenes/${sid}/thumb${v}`,
  // ai
  providers: () => req<{ providers: Provider[]; defaults: Record<string, string> }>('/providers'),
  createProvider: (b: ProviderInput) => req<{ provider: Provider }>('/providers', { method: 'POST', body: JSON.stringify(b) }).then((r) => r.provider),
  updateProvider: (id: string, b: Partial<ProviderInput>) => req<{ provider: Provider }>(`/providers/${id}`, { method: 'PATCH', body: JSON.stringify(b) }).then((r) => r.provider),
  deleteProvider: (id: string) => req<void>(`/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string, generate = false) => req<{ test: TestResult; provider: Provider }>(`/providers/${id}/test`, { method: 'POST', body: JSON.stringify({ generate }) }),
  previewModels: (b: { kind: string; baseUrl: string; apiKey?: string | null; providerId?: string }) => req<{ models: string[] }>('/providers/models', { method: 'POST', body: JSON.stringify(b) }).then((r) => r.models),
  providerModels: (id: string) => req<{ models: string[] }>(`/providers/${id}/models`).then((r) => r.models),
  usage: () => req<{ summary: UsageSummary[]; history: UsageRow[]; cache: { entries: number; hits: number } }>('/ai/usage'),
  aiSettings: () => req<{ settings: AiSettings }>('/ai/settings').then((r) => r.settings),
  saveAiSettings: (b: Partial<AiSettings>) => req<{ settings: AiSettings }>('/ai/settings', { method: 'PUT', body: JSON.stringify(b) }).then((r) => r.settings),
  analyzePreview: (pid: string, kind: 'frames' | 'scenes', b: object) => req<AnalysisPreview>(`/projects/${pid}/analyze-${kind}/preview`, { method: 'POST', body: JSON.stringify(b) }),
  analyze: (pid: string, kind: 'frames' | 'scenes', b: object) => req<{ job: Job }>(`/projects/${pid}/analyze-${kind}`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.job),
  analyzedFrames: (pid: string) => req<{ analyzed: { idx: number; reusedFrom: number | null; cached: boolean }[] }>(`/projects/${pid}/frame-analysis`).then((r) => r.analyzed),
  frameAnalysis: (pid: string, idx: number) => req<{ analysis: FrameAnalysis }>(`/projects/${pid}/frame-analysis/${idx}`).then((r) => r.analysis),
  prompts: (pid: string, platform: string) => req<PromptsData>(`/projects/${pid}/prompts?platform=${platform}`),
  generatePrompts: (pid: string, b: object) => req<{ generated: number; keptEdited: number }>(`/projects/${pid}/prompts/generate`, { method: 'POST', body: JSON.stringify(b) }),
  patchPromptElements: (pid: string, sid: string, b: object) => req<unknown>(`/projects/${pid}/prompts/${sid}/elements`, { method: 'PATCH', body: JSON.stringify(b) }),
  patchPrompt: (pid: string, sid: string, platform: string, b: object) => req<unknown>(`/projects/${pid}/prompts/${sid}/${platform}`, { method: 'PATCH', body: JSON.stringify(b) }),
  rerenderPrompt: (pid: string, sid: string, platform: string) => req<unknown>(`/projects/${pid}/prompts/${sid}/${platform}/rerender`, { method: 'POST', body: '{}' }),
  improvePrompt: (pid: string, sid: string, platform: string, b: object) => req<{ improvement: PromptImprovement; cached: boolean }>(`/projects/${pid}/prompts/${sid}/${platform}/improve`, { method: 'POST', body: JSON.stringify(b) }),
  decideImprovement: (pid: string, iid: string, d: 'accept' | 'reject') => req<unknown>(`/projects/${pid}/prompts/improvements/${iid}/${d}`, { method: 'POST', body: '{}' }),
  transcript: (pid: string) => req<TranscriptData>(`/projects/${pid}/transcript`),
  transcribePreview: (pid: string, b: object) => req<TranscribePreview>(`/projects/${pid}/transcribe/preview`, { method: 'POST', body: JSON.stringify(b) }),
  transcribe: (pid: string, b: object) => req<{ job: Job }>(`/projects/${pid}/transcribe`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.job),
  addSegment: (pid: string, b: object) => req<{ segment: Segment }>(`/projects/${pid}/transcript`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.segment),
  patchSegment: (pid: string, id: number, b: object) => req<{ segment: Segment }>(`/projects/${pid}/transcript/${id}`, { method: 'PATCH', body: JSON.stringify(b) }).then((r) => r.segment),
  deleteSegment: (pid: string, id: number) => req<void>(`/projects/${pid}/transcript/${id}`, { method: 'DELETE' }),
  applyTranscript: (pid: string) => req<{ updated: number; skipped: number }>(`/projects/${pid}/transcript/apply-scenes`, { method: 'POST', body: '{}' }),
  setReference: (pid: string, kind: 'characters' | 'objects', id: string, b: object) => req<{ entity: Entity }>(`/projects/${pid}/${kind}/${id}/reference`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.entity),
  deleteReference: (pid: string, kind: 'characters' | 'objects', id: string) => req<void>(`/projects/${pid}/${kind}/${id}/reference`, { method: 'DELETE' }),
  referenceUrl: (pid: string, kind: 'characters' | 'objects', id: string, v = '') => `/api/projects/${pid}/${kind}/${id}/reference${v}`,
  entities: (pid: string, kind: 'characters' | 'objects') => req<{ entities: Entity[] }>(`/projects/${pid}/${kind}`).then((r) => r.entities),
  createEntity: (pid: string, kind: 'characters' | 'objects', name: string, data?: Record<string, string>) => req<{ entity: Entity }>(`/projects/${pid}/${kind}`, { method: 'POST', body: JSON.stringify({ name, data }) }).then((r) => r.entity),
  patchEntity: (pid: string, kind: 'characters' | 'objects', id: string, b: object) => req<{ entity: Entity }>(`/projects/${pid}/${kind}/${id}`, { method: 'PATCH', body: JSON.stringify(b) }).then((r) => r.entity),
  deleteEntity: (pid: string, kind: 'characters' | 'objects', id: string) => req<void>(`/projects/${pid}/${kind}/${id}`, { method: 'DELETE' }),
  mergeEntity: (pid: string, kind: 'characters' | 'objects', id: string, into: string) => req<{ entity: Entity }>(`/projects/${pid}/${kind}/${id}/merge`, { method: 'POST', body: JSON.stringify({ into }) }).then((r) => r.entity),
  recreations: (pid: string) => req<RecreationsData>(`/projects/${pid}/recreations`),
  deleteRecreation: (pid: string, rid: string) => req<void>(`/projects/${pid}/recreations/${rid}`, { method: 'DELETE' }),
  recreationUrl: (pid: string, rid: string) => `/api/projects/${pid}/recreations/${rid}/file`,
  runCheck: (pid: string, b: object) => req<{ job: Job }>(`/projects/${pid}/checks`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.job),
  check: (pid: string, cid: string) => req<{ check: CheckFull }>(`/projects/${pid}/checks/${cid}`).then((r) => r.check),
  deleteCheck: (pid: string, cid: string) => req<void>(`/projects/${pid}/checks/${cid}`, { method: 'DELETE' }),
  checkImage: (pid: string, cid: string, idx: number) => `/api/projects/${pid}/checks/${cid}/scene/${idx}/image`,
  exportManifest: (pid: string) => req<ExportManifest>(`/projects/${pid}/export/manifest`),
  exportFileUrl: (pid: string, item: string, format: string, platform = 'generic') => `/api/projects/${pid}/export/file?item=${item}&format=${format}&platform=${platform}`,
  exportText: async (pid: string, item: string, format: string, platform = 'generic') => {
    const r = await fetch(`/api/projects/${pid}/export/file?item=${item}&format=${format}&platform=${platform}&inline=1`);
    if (!r.ok) throw new ApiError((await r.json().catch(() => null))?.error ?? `เกิดข้อผิดพลาด (HTTP ${r.status})`, r.status);
    return r.text();
  },
  exportZipUrl: (pid: string, items: string[], video = false) => `/api/projects/${pid}/export/zip?items=${items.join(',')}&video=${video ? 1 : 0}`,
  timeline: (pid: string, platform = 'generic') => req<TimelineData>(`/projects/${pid}/timeline?platform=${platform}`),
  videoUrl: (id: string) => `/api/projects/${id}/video/file`,
  posterUrl: (id: string) => `/api/projects/${id}/video/poster`,
};

export interface UploadHandle {
  promise: Promise<Project>;
  abort: () => void;
}

/** อัปโหลดด้วย XHR เพื่อให้ได้ progress จริงและยกเลิกได้ */
export function uploadVideo(
  projectId: string,
  file: File,
  onProgress: (loaded: number, total: number) => void,
  onUploaded: () => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<Project>((resolve, reject) => {
    xhr.open('POST', `/api/projects/${projectId}/video`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
    xhr.upload.onload = onUploaded;
    xhr.onload = () => {
      let body: any = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && body?.project) resolve(body.project);
      else { if (xhr.status === 401) window.dispatchEvent(new Event('auth-required')); reject(new ApiError(body?.error ?? `อัปโหลดไม่สำเร็จ (HTTP ${xhr.status})`, xhr.status)); }
    };
    xhr.onerror = () => reject(new ApiError('การเชื่อมต่อหลุดระหว่างอัปโหลด', 0));
    xhr.onabort = () => reject(new ApiError('ยกเลิกการอัปโหลดแล้ว', -1));
    const fd = new FormData();
    fd.append('video', file);
    xhr.send(fd);
  });
  return { promise, abort: () => xhr.abort() };
}

/** อัปโหลดวิดีโอที่สร้างใหม่ (Recreation Checker) พร้อม progress */
export function uploadRecreation(projectId: string, file: File, onProgress: (loaded: number, total: number) => void): UploadHandle & { promise: Promise<Recreation> } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<Recreation>((resolve, reject) => {
    xhr.open('POST', `/api/projects/${projectId}/recreations`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
    xhr.onload = () => {
      let body: any = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && body?.recreation) resolve(body.recreation);
      else { if (xhr.status === 401) window.dispatchEvent(new Event('auth-required')); reject(new ApiError(body?.error ?? `อัปโหลดไม่สำเร็จ (HTTP ${xhr.status})`, xhr.status)); }
    };
    xhr.onerror = () => reject(new ApiError('การเชื่อมต่อหลุดระหว่างอัปโหลด', 0));
    xhr.onabort = () => reject(new ApiError('ยกเลิกการอัปโหลดแล้ว', -1));
    const fd = new FormData(); fd.append('video', file); xhr.send(fd);
  });
  return { promise: promise as any, abort: () => xhr.abort() };
}
