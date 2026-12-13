import type { JobRow } from './queue.js';
import { runExtract } from './extract.js';
import { runDetectScenes } from './scenes.js';
import { runAnalyzeFrames } from './analyzeFrames.js';
import { runAnalyzeScenes } from './analyzeScenes.js';
import { runTranscribe } from './transcribe.js';
import { runCompare } from './compare.js';

export const handlers: Record<string, (job: JobRow) => Promise<unknown>> = {
  extract_frames: runExtract,
  detect_scenes: runDetectScenes,
  analyze_frames: runAnalyzeFrames,
  analyze_scenes: runAnalyzeScenes,
  transcribe: runTranscribe,
  compare_recreation: runCompare,
};
