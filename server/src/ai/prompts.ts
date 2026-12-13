import sharp from 'sharp';

export const PROMPT_VERSION = 'v1';
export type Quality = 'low' | 'standard' | 'high';
export const QUALITY_PX: Record<Quality, number> = { low: 512, standard: 768, high: 1280 };

export async function prepImage(input: Buffer, quality: Quality): Promise<Buffer> {
  return sharp(input).rotate().resize({ width: QUALITY_PX[quality], height: QUALITY_PX[quality], fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
}

/** ลายนิ้วมือภาพแบบหยาบ (average hash 8x8) ใช้ตรวจเฟรมที่เกือบเหมือนกันในโหมดประหยัด */
export async function aHash(input: Buffer): Promise<bigint> {
  const px = await sharp(input).resize(8, 8, { fit: 'fill' }).greyscale().raw().toBuffer();
  const avg = px.reduce((a, b) => a + b, 0) / px.length;
  let h = 0n;
  for (let i = 0; i < 64; i++) if (px[i]! >= avg) h |= 1n << BigInt(i);
  return h;
}
export function hamming(a: bigint, b: bigint): number {
  let x = a ^ b, n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

const lang = (l: 'en' | 'th') => (l === 'th' ? 'Write all text values in Thai.' : 'Write all text values in English.');

const RULES = `Rules:
- Describe ONLY what is visible in the provided image(s). Never invent text, names, dialogue, brands or backstory.
- Every field is an object {"text": string, "basis": "observed"|"inferred"|"unknown"}.
  "observed" = directly visible. "inferred" = a reasonable guess from visual cues (say so in the text). "unknown" = cannot be determined; use text "".
- Return a single JSON object and nothing else (no markdown, no commentary).`;

export const FRAME_SYSTEM = (l: 'en' | 'th') => `You are a meticulous video frame analyst for a video-recreation tool. ${lang(l)}\n${RULES}`;

export function framePrompt(ts: number): string {
  return `Analyze this single video frame (timestamp ${ts.toFixed(2)}s).
Return JSON with exactly these keys:
{
 "mainSubject": F, "background": F, "environment": F, "lighting": F, "shadows": F, "colors": F, "composition": F,
 "cameraAngle": F, "cameraMovement": F, "visualStyle": F, "motionChanges": F,
 "objects": [{"name": string, "description": string, "basis": B}],
 "characters": [{"label": string, "face": string, "hair": string, "clothing": string, "body": string, "accessories": string, "expression": string, "position": string, "action": string, "basis": B}]
}
where F = {"text": string, "basis": B} and B is "observed"|"inferred"|"unknown".
A single frame cannot show movement: set "cameraMovement" and "motionChanges" to {"text":"","basis":"unknown"}.
Use empty arrays when no objects/characters are visible.`;
}

export const SCENE_SYSTEM = (l: 'en' | 'th') => `You are a meticulous video scene analyst for a video-recreation tool. ${lang(l)}\n${RULES}\n- Entity matching: if a character/object matches one in the "Known" lists, return its "ref" (e.g. "C1"); only use "ref": null for a genuinely new one. Never create a new character for someone already known.`;

export interface KnownEntity { ref: string; name: string; summary: string }

export function scenePrompt(o: {
  start: number; end: number; times: number[]; prevSummary?: string; nextSummary?: string;
  characters: KnownEntity[]; objects: KnownEntity[]; transcript?: string;
}): string {
  const list = (a: KnownEntity[]) => (a.length ? a.map((e) => `- ${e.ref} "${e.name}": ${e.summary}`).join('\n') : '(none yet)');
  return `Analyze ONE video scene from ${o.start.toFixed(2)}s to ${o.end.toFixed(2)}s (duration ${(o.end - o.start).toFixed(2)}s).
You are given ${o.times.length} frame(s) in chronological order, sampled at: ${o.times.map((t) => t.toFixed(2) + 's').join(', ')}.
Camera movement and motion can only be inferred by comparing the frames: label such statements "inferred" and use "unknown" when frames do not allow it.
${o.prevSummary ? `Previous scene: ${o.prevSummary}\n` : ''}${o.transcript ? `Transcript within this scene (for context only):\n${o.transcript}\n` : ''}
Known characters:
${list(o.characters)}
Known objects:
${list(o.objects)}

Return JSON with exactly these keys:
{
 "description": F, "characterActions": F, "cameraAngle": F, "cameraMovement": F, "lighting": F, "colorGrading": F,
 "background": F, "environment": F, "visualStyle": F,
 "characters": [{"ref": string|null, "name": string|null, "face": string, "hairStyle": string, "hairColor": string, "clothing": string, "body": string, "accessories": string, "personalityEvidence": string, "position": string, "action": string, "expression": string, "basis": B}],
 "objects": [{"ref": string|null, "name": string, "description": string, "action": string, "basis": B}]
}
where F = {"text": string, "basis": B} and B is "observed"|"inferred"|"unknown".
Do NOT describe audio or dialogue. "personalityEvidence" must quote only visible/transcript evidence, otherwise "".`;
}

export type Basis = 'observed' | 'inferred' | 'unknown' | 'unspecified';
export interface Field { text: string; basis: Basis }

const BASES = new Set(['observed', 'inferred', 'unknown']);
export function toField(v: any): Field {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const text = typeof v.text === 'string' ? v.text.trim() : v.text == null ? '' : String(v.text);
    const basis: Basis = BASES.has(v.basis) ? v.basis : 'unspecified';
    return { text: basis === 'unknown' ? '' : text, basis: text === '' ? 'unknown' : basis };
  }
  if (typeof v === 'string') return { text: v.trim(), basis: v.trim() ? 'unspecified' : 'unknown' };
  return { text: '', basis: 'unknown' };
}
export const str = (v: any) => (typeof v === 'string' ? v.trim() : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export class ParseError extends Error {}
export function parseModelJson(text: string): any {
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new ParseError('โมเดลไม่ได้ตอบเป็น JSON');
  t = t.slice(a, b + 1);
  try { const j = JSON.parse(t); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { /* fallthrough */ }
  throw new ParseError('อ่าน JSON จากคำตอบของโมเดลไม่ได้');
}

export const FRAME_FIELDS = ['mainSubject', 'background', 'environment', 'lighting', 'shadows', 'colors', 'composition', 'cameraAngle', 'cameraMovement', 'visualStyle', 'motionChanges'] as const;
export function normalizeFrame(j: any) {
  const out: any = { fields: {}, objects: [], characters: [] };
  for (const k of FRAME_FIELDS) out.fields[k] = toField(j?.[k]);
  // เฟรมเดียวบอกการเคลื่อนไหวไม่ได้ — บังคับเป็น unknown ไม่ว่าโมเดลจะตอบอะไร
  out.fields.cameraMovement = { text: '', basis: 'unknown' };
  out.fields.motionChanges = { text: '', basis: 'unknown' };
  if (Array.isArray(j?.objects)) out.objects = j.objects.slice(0, 30).map((o: any) => ({ name: str(o?.name), description: str(o?.description), basis: toField({ text: 'x', basis: o?.basis }).basis }));
  if (Array.isArray(j?.characters)) out.characters = j.characters.slice(0, 20).map((c: any) => ({
    label: str(c?.label), face: str(c?.face), hair: str(c?.hair), clothing: str(c?.clothing), body: str(c?.body), accessories: str(c?.accessories),
    expression: str(c?.expression), position: str(c?.position), action: str(c?.action), basis: toField({ text: 'x', basis: c?.basis }).basis,
  }));
  return out;
}

export const SCENE_AI_FIELDS = ['description', 'characterActions', 'cameraAngle', 'cameraMovement', 'lighting', 'colorGrading', 'background', 'environment', 'visualStyle'] as const;
export function normalizeScene(j: any) {
  const fields: Record<string, Field> = {};
  for (const k of SCENE_AI_FIELDS) fields[k] = toField(j?.[k]);
  const chars = Array.isArray(j?.characters) ? j.characters.slice(0, 20).map((c: any) => ({
    ref: typeof c?.ref === 'string' && c.ref ? c.ref.trim() : null, name: typeof c?.name === 'string' && c.name.trim() ? c.name.trim() : null,
    face: str(c?.face), hairStyle: str(c?.hairStyle), hairColor: str(c?.hairColor), clothing: str(c?.clothing), body: str(c?.body),
    accessories: str(c?.accessories), personalityEvidence: str(c?.personalityEvidence), position: str(c?.position), action: str(c?.action),
    expression: str(c?.expression), basis: toField({ text: 'x', basis: c?.basis }).basis,
  })) : [];
  const objs = Array.isArray(j?.objects) ? j.objects.slice(0, 30).map((o: any) => ({
    ref: typeof o?.ref === 'string' && o.ref ? o.ref.trim() : null, name: str(o?.name), description: str(o?.description), action: str(o?.action),
    basis: toField({ text: 'x', basis: o?.basis }).basis,
  })).filter((o: any) => o.name) : [];
  return { fields, characters: chars, objects: objs };
}
