export interface VideoInfo {
  id: string;
  projectId: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  container: string | null;
  duration: number;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  rotation: number;
  orientation: 'landscape' | 'portrait' | 'square';
  fps: number | null;
  fpsIsVariable: boolean;
  frameCount: number | null;
  frameCountIsEstimate: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  bitRate: number | null;
  hasPoster: boolean;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  analysisStart: number | null;
  analysisEnd: number | null;
  createdAt: string;
  updatedAt: string;
  video: VideoInfo | null;
}

export interface StudioEvent {
  id: number;
  projectId: string | null;
  projectName: string;
  kind: string;
  status: 'success' | 'error' | string;
  message: string;
  createdAt: string;
}

export interface Stats {
  projects: number;
  videos: number;
  storageBytes: number;
  totalSeconds: number;
}

export interface Health {
  ok: boolean;
  tools: { ffmpeg: { ok: boolean; version: string }; ffprobe: { ok: boolean; version: string }; scenedetect?: { ok: boolean; version: string } };
  limits: { maxUploadBytes: number; formats: string[] };
}

export interface Job {
  id: string;
  projectId: string;
  kind: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  message: string;
  params: any;
  result: any;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  timeLimitSec?: number | null;
  limitTier?: 'normal' | 'hard' | 'extreme' | null;
}

export interface Scene {
  id: string;
  idx: number;
  start: number;
  end: number;
  duration: number;
  transition: string;
  source: 'auto' | 'manual';
  data: Record<string, any>;
  updatedAt: string;
}

export interface FrameInfo { idx: number; ts: number; width: number | null; height: number | null }
export interface FrameSet { mode: string; params: any; rangeStart: number; rangeEnd: number; count: number; createdAt: string }
export interface FramesPage { total: number; offset: number; limit: number; frames: FrameInfo[]; frameSet: FrameSet | null }
export interface ExtractPreview { rangeStart: number; rangeEnd: number; estimatedFrames: number | null; exact: boolean; maxFrames: number; exceedsMax: boolean }
export interface ExtractBody { mode: string; interval?: number; threshold?: number; maxFrames: number; rangeStart?: number; rangeEnd?: number }

export type Tier = 'local' | 'free' | 'paid';
export interface Quota { usedDay: number; usedMinute: number; dailyLimit: number | null; minuteLimit: number | null; remainingDay: number | null; reached: boolean; nearLimit: boolean }
export interface Provider {
  id: string; name: string; kind: 'ollama' | 'openai_compat' | 'gemini'; baseUrl: string; model: string; tier: Tier; enabled: boolean; priority: number;
  dailyLimit: number | null; minuteLimit: number | null; priceIn: number | null; priceOut: number | null; audioModel: string | null; hasKey: boolean; keyLast4: string | null;
  lastTestAt: string | null; lastTestOk: boolean | null; lastTestMsg: string | null; rateInfo: any; quota: Quota;
}
export interface ProviderInput { name: string; kind: Provider['kind']; baseUrl: string; apiKey?: string | null; model: string; tier: Tier; enabled?: boolean; priority?: number; dailyLimit?: number | null; minuteLimit?: number | null; priceIn?: number | null; priceOut?: number | null; audioModel?: string | null }
export interface TestResult { ok: boolean; message: string; latencyMs: number; modelFound: boolean | null; models?: string[]; usedQuota: boolean }
export interface UsageSummary { providerId: string; name: string; tier: Tier; quota: Quota; totalCalls: number; failedCalls: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number | null }
export interface UsageRow { id: number; providerName: string | null; purpose: string; model: string | null; inputTokens: number | null; outputTokens: number | null; ok: boolean; cached: boolean; error: string | null; createdAt: string }
export interface AiSettings { economyMode: boolean; quality: 'low' | 'standard' | 'high'; maxFramesPerRun: number; maxRequestsPerRun: number; language: 'en' | 'th' }
export interface Plan { primary: { id: string; name: string; tier: Tier; model: string; quota: Quota } | null; fallbacks: { id: string; name: string; tier: Tier }[]; reasons: string[] }
export interface AnalysisPreview {
  selected?: number; alreadyAnalyzed?: number; toProcess?: number; cachedResponses?: number; maxApiCalls: number; images: number; quality: string; economy?: boolean;
  economyNote?: string | null; plan: Plan; cacheCheckSkipped?: boolean; scenes?: number; framesPerScene?: number; note?: string;
}
export type Basis = 'observed' | 'inferred' | 'unknown' | 'unspecified';
export interface FrameAnalysis {
  fields: Record<string, { text: string; basis: Basis }>;
  objects: { name: string; description: string; basis: Basis }[];
  characters: Record<string, string>[];
  provider: string; model: string; cached: boolean; reusedFrom: number | null; createdAt: string;
}
export interface Appearance { id: number; sceneId: string; sceneIdx: number | null; start: number | null; end: number | null; data: Record<string, string> }
export interface Entity { id: string; ref: string; kind: 'character' | 'object'; name: string; data: Record<string, any>; source: string; appearances: Appearance[]; updatedAt: string }
export interface NeedsApproval { id: string; name: string; model: string }

export type SegKind = 'speech' | 'music' | 'sfx' | 'ambient' | 'silence' | 'sound';
export interface Segment { id: number; start: number; end: number; kind: SegKind; speaker: string | null; text: string; emotion: string | null; source: 'asr' | 'detected' | 'manual'; edited: boolean }
export interface AudioAnalysis { engine: 'local' | 'api'; model: string; providerName: string | null; language: string | null; rangeStart: number; rangeEnd: number; speechCount: number; partial: boolean; note: string | null; createdAt: string }
export interface TranscriptData {
  segments: Segment[]; analysis: AudioAnalysis | null;
  engines: { local: { available: boolean; models: string[] }; api: { id: string; name: string; tier: Tier; audioModel: string | null; quota: Quota }[] };
}
export interface TranscribePreview { rangeStart: number; rangeEnd: number; seconds: number; requests?: number; provider?: { id: string; name: string; tier: Tier; audioModel: string | null; quota: Quota } | null; reasons?: string[]; local?: { available: boolean; model: string }; note?: string }

export type ElBasis = 'analysis' | 'transcript' | 'derived' | 'default' | 'user' | 'unspecified';
export interface PromptEl { text: string; basis: ElBasis; edited?: boolean }
export interface PromptExtras { recommendedDuration: number; shots: number; camera: string; motion: string; audio: string; characterReference: string; warnings: string[] }
export interface PromptImprovement { id: string; sceneId: string; platform: string; mode: 'rewrite' | 'review'; original: string; improved: string | null; status: 'pending' | 'accepted' | 'rejected'; provider: string | null; model: string | null; createdAt: string;
  result: { changes?: { area: string; description: string }[]; issues?: { area: string; problem: string; suggestion: string }[]; missing: string[]; warnings: string[]; focus: string[] } }
export interface PromptScene {
  sceneId: string; idx: number; start: number; end: number; duration: number; elements: Record<string, PromptEl> | null; missing: string[] | null;
  output: { prompt: string; negative: string; extras: PromptExtras; edited: boolean; source: 'template' | 'improved'; updatedAt: string } | null; pendingImprovement: PromptImprovement | null;
}
export interface AdapterInfo { id: string; name: string; clip: { min: number; max: number }; supportsNegative: boolean; supportsAudio: boolean; notes: string[] }
export interface PromptsData { elements: { key: string; th: string }[]; adapters: AdapterInfo[]; platform: string; scenes: PromptScene[] }

// ---- Phase 6 ----
export type Dim = 'visual' | 'color' | 'lighting' | 'motion' | 'camera' | 'audio';
export interface Recreation { id: string; originalName: string; mime: string; sizeBytes: number; duration: number; width: number; height: number; fps: number | null; hasAudio: boolean; createdAt: string }
export interface CheckSummary { id: string; recreationId: string; params: { recreationId: string; samples: number; offset: number }; overall: number | null; createdAt: string }
export interface Methodology { summary: string; steps: string[]; limitations: string[] }
export interface RecreationsData { recreations: Recreation[]; checks: CheckSummary[]; methodology: Methodology; weights: Record<Dim, number>; max: number }
export interface CheckFinding { dim: Dim | 'general'; severity: 'info' | 'warn'; text: string }
export interface CheckScene { sceneId: string; idx: number; start: number; end: number; recStart: number; recEnd: number; samples: number; error?: string; dims: Partial<Record<Dim, number>>; score: number | null; findings: CheckFinding[] }
export interface CheckResult {
  overall: number | null; dimAverages: Partial<Record<Dim, number>>; scenes: CheckScene[]; general: CheckFinding[];
  suggestions: { sceneId: string; idx: number; dim: Dim; elementKeys: string[]; text: string }[]; offset: number; notEvaluated: string[]; engine: string; samples: number;
  durations: { original: number; recreated: number }; recreation: Recreation;
}
export interface CheckFull { id: string; recreationId: string; params: CheckSummary['params']; overall: number | null; createdAt: string; result: CheckResult }

export interface ExportItem { id: string; label: string; formats: string[]; available: boolean; reason?: string; platforms?: string[] }
export interface ExportManifest { project: { id: string; name: string }; items: ExportItem[]; platforms: { id: string; name: string }[] }

export interface TimelineScene { id: string; idx: number; start: number; end: number; transition: string; description: string; prompt: { text: string; edited: boolean; stale: boolean; pendingImprovement: boolean } | null }
export interface TimelineEntity { id: string; ref: string; name: string; hasReference: boolean; spans: { sceneId: string; start: number; end: number }[] }
export interface TimelineData {
  duration: number; hasAudio: boolean; platform: string;
  frames: { total: number; times: number[]; downsampled: boolean; analyzed: number };
  scenes: TimelineScene[]; characters: TimelineEntity[]; objects: TimelineEntity[]; transcript: Segment[];
}
