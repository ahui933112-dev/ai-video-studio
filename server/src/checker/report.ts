// คำนวณคะแนน/ข้อค้นพบ/คำแนะนำจากเมตริกดิบของ py/compare.py — ฟังก์ชันล้วน (ไม่มี I/O) เพื่อทดสอบได้

export const METHODOLOGY = {
  summary: 'เทียบภาพของวิดีโอที่สร้างใหม่กับต้นฉบับเป็นรายฉาก ด้วยการคำนวณทางสถิติภาพ (OpenCV) — ไม่ได้ใช้ AI และไม่ได้ “เข้าใจ” เนื้อหา',
  steps: [
    'จัดเวลา: แมปเวลาของแต่ละฉากในต้นฉบับไปยังวิดีโอใหม่ตามสัดส่วนความยาวรวม (บวกค่าเลื่อนเวลาที่ผู้ใช้ตั้ง) ไม่ได้ตรวจจับจุดตัดของวิดีโอใหม่',
    'สุ่มเฟรมจากแต่ละฉาก N จุด (ค่าเริ่มต้น 5) ที่ตำแหน่งกึ่งกลางของช่วงย่อยที่เท่ากัน แล้วจับคู่กับเฟรมที่เวลาแมปกัน; ถ้าสัดส่วนภาพต่างกัน จะตัดกึ่งกลางภาพวิดีโอใหม่ให้เท่าต้นฉบับ แล้วย่อเหลือ 320×180',
    'Visual = 50% SSIM โครงสร้างภาพ (ภาพเทาที่ปรับความสว่าง/คอนทราสต์ให้เท่ากันก่อน เพื่อไม่ให้ซ้ำกับมิติแสง) + 35% ความสัมพันธ์ของการจัดวางความสว่างแบบกริด 16×9 + 15% ความคล้ายของฮิสโตแกรมสี HSV',
    'Color = 60% ระยะสีเฉลี่ยใน Lab (ΔE ≥ 50 = 0 คะแนน) + 40% ฮิสโตแกรมสี',
    'Lighting = 50% รูปแบบแสงแบบกริด 3×3 + 25% คอนทราสต์ + 25% ความสว่างเฉลี่ย',
    'Motion = อัตราส่วนพลังงานความต่างระหว่างเฟรมต่อเนื่อง (ต่ำ/สูง) ภายในฉาก; Camera = ทิศการเลื่อนภาพทั้งเฟรมโดย phase correlation (ประมาณการ)',
    'Audio (เมื่อทั้งสองวิดีโอมีเสียง) = ความสัมพันธ์ของรูปทรงความดัง (RMS) + ผลต่างระดับเสียงเฉลี่ย ไม่ได้เทียบเนื้อหาเสียงพูด/ดนตรี',
    'คะแนนฉาก = ถ่วงน้ำหนัก Visual 30, Color 20, Lighting 15, Motion 15, Camera 10, Audio 10 (ตัดมิติที่ไม่มีข้อมูลออกแล้วปรับสัดส่วน); คะแนนรวม = เฉลี่ยถ่วงน้ำหนักตามความยาวฉาก',
  ],
  limitations: [
    'คะแนนเป็นตัวเลขทางสถิติของพิกเซล ไม่ใช่การประเมินความเหมือนแบบมนุษย์ และไม่ได้ผ่านการเทียบกับคะแนนของมนุษย์ — อย่าใช้เป็นคำตัดสินว่าวิดีโอ “ดี/ไม่ดี”',
    'วิดีโอที่สร้างด้วย AI อาจมีเนื้อหาตรงกับต้นฉบับแต่พิกเซลต่างกันมาก คะแนนจึงอาจต่ำแม้คนมองว่าใกล้เคียง และตรงกันข้ามภาพที่โทนสีคล้ายกันอาจได้คะแนนสูงแม้เนื้อหาต่างกัน',
    'หากจังหวะ/ความยาวของฉากในวิดีโอใหม่ไม่ตรงกับต้นฉบับ เฟรมที่จับคู่จะไม่ใช่ช่วงเดียวกัน และคะแนนจะต่ำ — ลองปรับค่าเลื่อนเวลา',
    'ไม่ได้ประเมิน: ลักษณะ/ตำแหน่งของตัวละคร, มุมกล้อง (เช่น ระยะใกล้-ไกล), ความหมายของเนื้อหา, เนื้อหาของเสียงพูดและดนตรี — ต้องใช้ AI Vision หรือผู้ตรวจที่เป็นมนุษย์ (ยังไม่ได้พัฒนาในระบบนี้)',
    'การประมาณการเคลื่อนกล้องปนกับการเคลื่อนไหวของวัตถุในฉาก จึงเป็นเพียงค่าประมาณ',
  ],
};

export const WEIGHTS = { visual: 0.3, color: 0.2, lighting: 0.15, motion: 0.15, camera: 0.1, audio: 0.1 } as const;
export type Dim = keyof typeof WEIGHTS;
export const DIM_TH: Record<Dim, string> = { visual: 'ภาพ/การจัดวาง', color: 'สี', lighting: 'แสง', motion: 'การเคลื่อนไหว', camera: 'การเคลื่อนกล้อง (ประมาณ)', audio: 'รูปทรงความดังของเสียง' };
// องค์ประกอบ prompt ที่เกี่ยวกับแต่ละมิติ (ใช้แนะนำว่าควรแก้ส่วนไหน)
export const DIM_ELEMENTS: Record<Dim, string[]> = {
  visual: ['composition', 'cameraAngle', 'characterAction', 'environment'], color: ['colorGrading', 'visualStyle'], lighting: ['lighting', 'shadows', 'colorGrading'],
  motion: ['motionDetails', 'characterAction', 'objectMovement'], camera: ['cameraMovement', 'cameraAngle'], audio: ['soundEffects', 'backgroundMusic', 'dialogue'],
};
const CAM_TH: Record<string, string> = { static: 'กล้องนิ่ง', static_or_subject_motion: 'กล้องนิ่งหรือมีแต่วัตถุเคลื่อนไหว', pan_left: 'แพนซ้าย', pan_right: 'แพนขวา', tilt_up: 'เงยขึ้น', tilt_down: 'ก้มลง' };

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const pct = (x: number) => Math.round(clamp01(x) * 100);
const f1 = (x: number) => (Math.round(x * 10) / 10).toString();

export interface RawScene {
  sceneId: string; idx: number; start?: number; end?: number; recStart?: number; recEnd?: number; samples?: number; error?: string;
  ssim?: number; layout?: number; hist?: number; deltaE?: number; colorScore?: number; lightGrid?: number; contrastScore?: number;
  orig?: { L: number; contrast: number; sat: number; warm: number }; rec?: { L: number; contrast: number; sat: number; warm: number };
  motion?: { orig: number; rec: number; score: number } | null; camera?: { orig: string | null; rec: string | null; score: number } | null; audio?: { origDb: number; recDb: number; score: number } | null;
}
export interface Finding { dim: Dim | 'general'; severity: 'info' | 'warn'; text: string }
export interface Suggestion { sceneId: string; idx: number; dim: Dim; elementKeys: string[]; text: string }
export interface SceneScore {
  sceneId: string; idx: number; start: number; end: number; recStart: number; recEnd: number; samples: number; error?: string;
  dims: Partial<Record<Dim, number>>; score: number | null; findings: Finding[]; raw: RawScene;
}

export function sceneScore(r: RawScene): SceneScore {
  const base = { sceneId: r.sceneId, idx: r.idx, start: r.start ?? 0, end: r.end ?? 0, recStart: r.recStart ?? 0, recEnd: r.recEnd ?? 0, samples: r.samples ?? 0, raw: r };
  if (r.error || r.ssim === undefined) return { ...base, error: r.error ?? 'ไม่มีข้อมูล', dims: {}, score: null, findings: [] };
  const dims: Partial<Record<Dim, number>> = {};
  dims.visual = 0.5 * r.ssim! + 0.35 * r.layout! + 0.15 * r.hist!;
  dims.color = 0.6 * r.colorScore! + 0.4 * r.hist!;
  const dL = Math.abs((r.orig!.L ?? 0) - (r.rec!.L ?? 0));
  dims.lighting = 0.5 * r.lightGrid! + 0.25 * r.contrastScore! + 0.25 * clamp01(1 - dL / 40);
  if (r.motion) dims.motion = r.motion.score;
  if (r.camera) dims.camera = r.camera.score;
  if (r.audio) dims.audio = r.audio.score;
  let w = 0, acc = 0;
  for (const d of Object.keys(dims) as Dim[]) { w += WEIGHTS[d]; acc += WEIGHTS[d] * clamp01(dims[d]!); }
  const out: SceneScore = { ...base, dims, score: w ? Math.round((acc / w) * 1000) / 10 : null, findings: [] };
  out.findings = findingsFor(r, dims);
  return out;
}

function findingsFor(r: RawScene, dims: Partial<Record<Dim, number>>): Finding[] {
  const f: Finding[] = []; const o = r.orig!, n = r.rec!;
  const add = (dim: Dim, text: string) => f.push({ dim, severity: 'warn', text });
  const dL = n.L - o.L;
  if (Math.abs(dL) >= 8) add('lighting', `วิดีโอใหม่${dL > 0 ? 'สว่างกว่า' : 'มืดกว่า'}ต้นฉบับ (ความสว่างเฉลี่ย ${f1(n.L)} เทียบ ${f1(o.L)} จาก 100)`);
  if (Math.abs(n.contrast - o.contrast) >= 8) add('lighting', `คอนทราสต์${n.contrast > o.contrast ? 'สูงกว่า' : 'ต่ำกว่า'}ต้นฉบับ (${f1(n.contrast)} เทียบ ${f1(o.contrast)})`);
  if ((dims.lighting ?? 1) < 0.6 && Math.abs(dL) < 8 && (r.lightGrid ?? 1) < 0.8) add('lighting', 'ทิศทาง/การกระจายของแสงในเฟรมต่างจากต้นฉบับ (สว่างคนละมุมของภาพ)');
  if (Math.abs(n.sat - o.sat) >= 10) add('color', `ความอิ่มตัวของสี${n.sat > o.sat ? 'สูงกว่า' : 'ต่ำกว่า'}ต้นฉบับ (${f1(n.sat)}% เทียบ ${f1(o.sat)}%)`);
  if (Math.abs(n.warm - o.warm) >= 15) add('color', `โทนสี${n.warm > o.warm ? 'อุ่นกว่า (ไปทางแดง/เหลือง)' : 'เย็นกว่า (ไปทางน้ำเงิน)'}ต้นฉบับ`);
  if ((r.deltaE ?? 0) >= 20 && !f.some((x) => x.dim === 'color')) add('color', `สีเฉลี่ยของภาพต่างจากต้นฉบับชัดเจน (ΔE ${f1(r.deltaE!)})`);
  if ((r.layout ?? 1) < 0.6) add('visual', 'การจัดวางความสว่าง/ตำแหน่งขององค์ประกอบในเฟรมต่างจากต้นฉบับ');
  if ((r.ssim ?? 1) < 0.3 && (r.layout ?? 1) >= 0.6) add('visual', 'รายละเอียดภาพต่างจากต้นฉบับมาก แม้การจัดวางโดยรวมใกล้เคียง');
  if (r.motion) {
    const a = r.motion.orig, b = r.motion.rec;
    if (Math.max(a, b) >= 1.0 && r.motion.score < 0.6) add('motion', `วิดีโอใหม่เคลื่อนไหว${b > a ? 'มากกว่า' : 'น้อยกว่า'}ต้นฉบับ (พลังงานการเคลื่อนไหว ${f1(b)} เทียบ ${f1(a)})`);
  }
  if (r.camera && r.camera.score < 0.5) add('camera', `การเคลื่อนกล้องต่างกัน: ต้นฉบับ “${CAM_TH[r.camera.orig ?? ''] ?? '?'}” วิดีโอใหม่ “${CAM_TH[r.camera.rec ?? ''] ?? '?'}” (ค่าประมาณ)`);
  if (r.audio && r.audio.score < 0.5) add('audio', `รูปทรงความดังของเสียงต่างกัน (เฉลี่ย ${f1(r.audio.recDb)} dB เทียบ ${f1(r.audio.origDb)} dB)`);
  return f;
}

export interface CheckInput { raw: RawScene[]; durOrig: number; durRec: number; origAspect: number; recAspect: number; orig: Meta; rec: Meta; offset: number }
export interface Meta { width: number; height: number; fps: number | null; hasAudio: boolean }

export function buildReport(inp: CheckInput) {
  const scenes = inp.raw.map(sceneScore);
  const valid = scenes.filter((s) => s.score !== null);
  const totalDur = valid.reduce((a, s) => a + Math.max(0.001, s.end - s.start), 0);
  const overall = valid.length ? Math.round((valid.reduce((a, s) => a + s.score! * Math.max(0.001, s.end - s.start), 0) / totalDur) * 10) / 10 : null;
  const dimAvg: Partial<Record<Dim, number>> = {};
  for (const d of Object.keys(WEIGHTS) as Dim[]) {
    const xs = valid.filter((s) => s.dims[d] !== undefined);
    if (xs.length) dimAvg[d] = Math.round((xs.reduce((a, s) => a + s.dims[d]! * (s.end - s.start), 0) / xs.reduce((a, s) => a + (s.end - s.start), 0)) * 1000) / 10;
  }
  const general: Finding[] = [];
  const ratio = inp.durRec / inp.durOrig;
  if (Math.abs(ratio - 1) > 0.1) general.push({ dim: 'general', severity: 'warn', text: `ความยาวต่างกัน: ต้นฉบับ ${f1(inp.durOrig)} วินาที วิดีโอใหม่ ${f1(inp.durRec)} วินาที (${pct(ratio)}%) — การจับคู่ฉากตามสัดส่วนอาจคลาดเคลื่อน` });
  if (Math.abs(inp.origAspect / inp.recAspect - 1) > 0.05) general.push({ dim: 'general', severity: 'warn', text: `สัดส่วนภาพต่างกัน (${f1(inp.origAspect)} เทียบ ${f1(inp.recAspect)}) — ระบบตัดกึ่งกลางวิดีโอใหม่ก่อนเทียบ` });
  if (inp.rec.width * inp.rec.height < inp.orig.width * inp.orig.height * 0.5) general.push({ dim: 'general', severity: 'info', text: `ความละเอียดวิดีโอใหม่ต่ำกว่าต้นฉบับ (${inp.rec.width}×${inp.rec.height} เทียบ ${inp.orig.width}×${inp.orig.height})` });
  if (inp.orig.hasAudio !== inp.rec.hasAudio) general.push({ dim: 'general', severity: 'info', text: inp.orig.hasAudio ? 'วิดีโอใหม่ไม่มีเสียง จึงไม่ได้เทียบเสียง' : 'ต้นฉบับไม่มีเสียง จึงไม่ได้เทียบเสียง' });
  if (inp.orig.fps && inp.rec.fps && Math.abs(inp.orig.fps - inp.rec.fps) > 2) general.push({ dim: 'general', severity: 'info', text: `เฟรมเรตต่างกัน (${f1(inp.orig.fps)} เทียบ ${f1(inp.rec.fps)} fps)` });
  const suggestions: Suggestion[] = [];
  for (const s of valid) {
    const seen = new Set<Dim>();
    for (const x of s.findings) {
      if (x.dim === 'general' || seen.has(x.dim)) continue; seen.add(x.dim);
      suggestions.push({ sceneId: s.sceneId, idx: s.idx, dim: x.dim, elementKeys: DIM_ELEMENTS[x.dim], text: `Scene ${s.idx + 1}: ${x.text} → ตรวจและระบุ “${DIM_TH[x.dim]}” ให้ชัดใน Prompt (องค์ประกอบ ${DIM_ELEMENTS[x.dim].join(', ')}) แล้วสร้างวิดีโอใหม่ฉากนี้` });
    }
  }
  return { overall, dimAverages: dimAvg, scenes, general, suggestions, offset: inp.offset, durations: { original: inp.durOrig, recreated: inp.durRec }, notEvaluated: ['ลักษณะตัวละคร', 'ตำแหน่งตัวละคร', 'มุมกล้อง/ขนาดภาพ', 'ความหมายของเนื้อหา', 'เนื้อหาเสียงพูด/ดนตรี'] };
}
